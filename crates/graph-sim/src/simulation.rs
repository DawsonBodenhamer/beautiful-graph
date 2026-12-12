pub const NODE_WIDTH: usize = 10;
pub const LINK_WIDTH: usize = 3;
const X: usize = 0;
const Y: usize = 1;
const VX: usize = 2;
const VY: usize = 3;
const FX: usize = 4;
const FY: usize = 5;
const DEGREE: usize = 6;
const FIX_X: usize = 7;
const FIX_Y: usize = 8;
const CENTER_WEIGHT: usize = 9;
const VELOCITY_RETENTION: f64 = 0.6;
const MIN_DISTANCE_SQUARED: f64 = 30.0 * 30.0;
const JIGGLE_SCALE: f64 = 1e-6;
const BARNES_HUT_THETA_SQUARED: f64 = 0.9 * 0.9;

pub struct Quad {
    cx: f64,
    cy: f64,
    half: f64,
    mass: f64,
    mx: f64,
    my: f64,
    point: i32,
    children: [i32; 4],
}

impl Quad {
    fn new(cx: f64, cy: f64, half: f64) -> Self {
        Self {
            cx,
            cy,
            half,
            mass: 0.0,
            mx: 0.0,
            my: 0.0,
            point: -1,
            children: [-1; 4],
        }
    }
}

pub struct RimWind {
    pub center_x: f64,
    pub center_y: f64,
    pub inverse_x: f64,
    pub inverse_y: f64,
    pub impulse: f64,
    pub phase_x: f64,
    pub phase_y: f64,
}

pub struct ForceConfig {
    pub alpha: f64,
    pub center: f64,
    pub charge: f64,
    pub link: f64,
    pub distance: f64,
    pub aspect: f64,
    pub wind: Option<RimWind>,
}

pub fn tick(
    nodes: &mut [f64],
    links: &[u32],
    config: ForceConfig,
    random_state: &mut u32,
    quads: &mut Vec<Quad>,
) -> Result<(), ()> {
    if nodes.len() % NODE_WIDTH != 0
        || links.len() % LINK_WIDTH != 0
        || ![
            config.alpha,
            config.center,
            config.charge,
            config.link,
            config.distance,
            config.aspect,
        ]
        .iter()
        .all(|value| value.is_finite())
        || !(1.0..=2.0).contains(&config.aspect)
    {
        return Err(());
    }
    link_force(nodes, links, &config, random_state)?;
    center_and_charge(nodes, &config, random_state, quads);
    if let Some(wind) = &config.wind {
        apply_rim_wind(nodes, wind);
    }
    integrate(nodes);
    if nodes.iter().all(|value| value.is_finite()) {
        Ok(())
    } else {
        Err(())
    }
}

fn link_force(
    nodes: &mut [f64],
    links: &[u32],
    config: &ForceConfig,
    rng: &mut u32,
) -> Result<(), ()> {
    let count = nodes.len() / NODE_WIDTH;
    for edge in links.chunks_exact(LINK_WIDTH) {
        let source = edge[0] as usize;
        let target = edge[1] as usize;
        if source >= count || target >= count || source == target {
            return Err(());
        }
        let si = source * NODE_WIDTH;
        let ti = target * NODE_WIDTH;
        let mut dx = nodes[ti + X] + nodes[ti + VX] - nodes[si + X] - nodes[si + VX];
        let mut dy = nodes[ti + Y] + nodes[ti + VY] - nodes[si + Y] - nodes[si + VY];
        if dx == 0.0 {
            dx = jiggle(rng);
        }
        if dy == 0.0 {
            dy = jiggle(rng);
        }
        let length = dx.hypot(dy);
        let source_degree = nodes[si + DEGREE].max(1.0);
        let target_degree = nodes[ti + DEGREE].max(1.0);
        let clearance = f64::from(f32::from_bits(edge[2]));
        let factor = sibling_spring_extension(length, config.distance, clearance) / length * config.alpha * config.link
            / source_degree.min(target_degree);
        let bias = source_degree / (source_degree + target_degree);
        dx *= factor;
        dy *= factor;
        nodes[ti + VX] -= dx * bias;
        nodes[ti + VY] -= dy * bias;
        nodes[si + VX] += dx * (1.0 - bias);
        nodes[si + VY] += dy * (1.0 - bias);
    }
    Ok(())
}

fn sibling_spring_extension(length: f64, rest: f64, clearance: f64) -> f64 {
    let extension = length - rest;
    if extension <= 0.0 || clearance <= rest {
        return extension;
    }
    (length - clearance).max(0.0)
}

fn center_and_charge(
    nodes: &mut [f64],
    config: &ForceConfig,
    rng: &mut u32,
    quads: &mut Vec<Quad>,
) {
    let count = nodes.len() / NODE_WIDTH;
    for index in 0..count {
        let i = index * NODE_WIDTH;
        let strength = config.center * config.alpha * nodes[i + CENTER_WEIGHT];
        nodes[i + VX] -= nodes[i + X] * strength / config.aspect;
        nodes[i + VY] -= nodes[i + Y] * strength * config.aspect;
    }
    build_quadtree(nodes, quads);
    if quads.is_empty() {
        return;
    }
    for index in 0..count {
        let i = index * NODE_WIDTH;
        let (mut vx, mut vy) = (nodes[i + VX], nodes[i + VY]);
        apply_charge(0, index, nodes, quads, config, rng, &mut vx, &mut vy);
        nodes[i + VX] = vx;
        nodes[i + VY] = vy;
    }
}

fn apply_rim_wind(nodes: &mut [f64], wind: &RimWind) {
    for node in nodes.chunks_exact_mut(NODE_WIDTH) {
        if node[FIX_X] != 0.0 || node[FIX_Y] != 0.0 {
            continue;
        }
        let dx = node[X] - wind.center_x;
        let dy = node[Y] - wind.center_y;
        let ellipse_x = dx * wind.inverse_x;
        let ellipse_y = dy * wind.inverse_y;
        let radius_squared = ellipse_x * ellipse_x + ellipse_y * ellipse_y;
        if radius_squared <= 0.49 {
            continue;
        }
        let t = ((radius_squared.sqrt() - 0.7) / 0.33).min(1.0);
        let distance = dx.hypot(dy);
        let sector = 1.0 + (dx * wind.phase_x + dy * wind.phase_y) / distance;
        let push = wind.impulse * sector * t * t * (3.0 - 2.0 * t) / distance;
        node[VX] -= dy * push;
        node[VY] += dx * push;
    }
}

fn build_quadtree(nodes: &[f64], quads: &mut Vec<Quad>) {
    quads.clear();
    if nodes.is_empty() {
        return;
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for node in nodes.chunks_exact(NODE_WIDTH) {
        min_x = min_x.min(node[X]);
        min_y = min_y.min(node[Y]);
        max_x = max_x.max(node[X]);
        max_y = max_y.max(node[Y]);
    }
    let half = (max_x - min_x).max(max_y - min_y).max(1.0) / 2.0 + JIGGLE_SCALE;
    quads.push(Quad::new(
        (min_x + max_x) / 2.0,
        (min_y + max_y) / 2.0,
        half,
    ));
    for point in 0..nodes.len() / NODE_WIDTH {
        insert_point(0, point, 0, nodes, quads);
    }
    accumulate(0, nodes, quads);
}

fn insert_point(index: usize, point: usize, depth: usize, nodes: &[f64], quads: &mut Vec<Quad>) {
    if quads[index].point < 0 && quads[index].children[0] < 0 {
        quads[index].point = point as i32;
        return;
    }
    if depth >= 40 {
        return;
    }
    if quads[index].children[0] < 0 {
        let existing = quads[index].point;
        quads[index].point = -1;
        split(index, quads);
        if existing >= 0 {
            let child = child_for(
                index,
                nodes[existing as usize * NODE_WIDTH + X],
                nodes[existing as usize * NODE_WIDTH + Y],
                quads,
            );
            insert_point(child, existing as usize, depth + 1, nodes, quads);
        }
    }
    let offset = point * NODE_WIDTH;
    let child = child_for(index, nodes[offset + X], nodes[offset + Y], quads);
    insert_point(child, point, depth + 1, nodes, quads);
}

fn split(index: usize, quads: &mut Vec<Quad>) {
    let (cx, cy, half) = (quads[index].cx, quads[index].cy, quads[index].half / 2.0);
    for child in 0..4 {
        let x = cx + if child & 1 != 0 { half } else { -half };
        let y = cy + if child & 2 != 0 { half } else { -half };
        quads[index].children[child] = quads.len() as i32;
        quads.push(Quad::new(x, y, half));
    }
}

fn child_for(index: usize, x: f64, y: f64, quads: &[Quad]) -> usize {
    let slot = usize::from(x >= quads[index].cx) | (usize::from(y >= quads[index].cy) << 1);
    quads[index].children[slot] as usize
}

fn accumulate(index: usize, nodes: &[f64], quads: &mut [Quad]) {
    if quads[index].children[0] < 0 {
        if quads[index].point >= 0 {
            let offset = quads[index].point as usize * NODE_WIDTH;
            quads[index].mass = 1.0;
            quads[index].mx = nodes[offset + X];
            quads[index].my = nodes[offset + Y];
        }
        return;
    }
    let children = quads[index].children;
    for child in children {
        let child = child as usize;
        accumulate(child, nodes, quads);
        quads[index].mass += quads[child].mass;
        quads[index].mx += quads[child].mx;
        quads[index].my += quads[child].my;
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_charge(
    index: usize,
    point: usize,
    nodes: &[f64],
    quads: &[Quad],
    config: &ForceConfig,
    rng: &mut u32,
    vx: &mut f64,
    vy: &mut f64,
) {
    let quad = &quads[index];
    if quad.mass == 0.0 {
        return;
    }
    let offset = point * NODE_WIDTH;
    let mut dx = quad.mx / quad.mass - nodes[offset + X];
    let mut dy = quad.my / quad.mass - nodes[offset + Y];
    if dx == 0.0 {
        dx = jiggle(rng)
    }
    if dy == 0.0 {
        dy = jiggle(rng)
    }
    let mut distance_squared = dx * dx + dy * dy;
    let internal = quad.children[0] >= 0;
    if internal && (quad.half * 2.0).powi(2) >= BARNES_HUT_THETA_SQUARED * distance_squared {
        for child in quad.children {
            if child >= 0 {
                apply_charge(child as usize, point, nodes, quads, config, rng, vx, vy)
            }
        }
        return;
    }
    let mass = if internal {
        quad.mass
    } else if quad.point == point as i32 {
        quad.mass - 1.0
    } else {
        quad.mass
    };
    if mass <= 0.0 {
        return;
    }
    if distance_squared < MIN_DISTANCE_SQUARED {
        distance_squared = (MIN_DISTANCE_SQUARED * distance_squared).sqrt()
    }
    let scale = config.charge * mass * config.alpha / distance_squared;
    *vx += dx * scale;
    *vy += dy * scale;
}

fn integrate(nodes: &mut [f64]) {
    for node in nodes.chunks_exact_mut(NODE_WIDTH) {
        if node[FIX_X] == 0.0 {
            node[VX] *= VELOCITY_RETENTION;
            node[X] += node[VX];
        } else {
            node[X] = node[FX];
            node[VX] = 0.0;
        }
        if node[FIX_Y] == 0.0 {
            node[VY] *= VELOCITY_RETENTION;
            node[Y] += node[VY];
        } else {
            node[Y] = node[FY];
            node[VY] = 0.0;
        }
    }
}

fn jiggle(state: &mut u32) -> f64 {
    *state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    (f64::from(*state) / 4_294_967_296.0 - 0.5) * JIGGLE_SCALE
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(x: f64, y: f64) -> [f64; NODE_WIDTH] {
        [x, y, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0]
    }

    #[test]
    fn center_damping_and_integration_are_finite() {
        let mut nodes = node(100.0, -50.0).to_vec();
        nodes[VX] = 2.0;
        nodes[VY] = -1.0;
        tick(
            &mut nodes,
            &[],
            ForceConfig {
                alpha: 1.0,
                center: 0.1,
                charge: -1000.0,
                link: 1.0,
                distance: 250.0,
                aspect: 1.0,
                wind: None,
            },
            &mut 1,
            &mut Vec::new(),
        )
        .unwrap();
        assert!(nodes.iter().all(|value| value.is_finite()));
        assert!(nodes[X] < 100.0);
        assert!(nodes[Y] > -50.0);
    }

    #[test]
    fn invalid_memory_shapes_and_links_fail_closed() {
        let config = ForceConfig {
            alpha: 1.0,
            center: 0.1,
            charge: -1000.0,
            link: 1.0,
            distance: 250.0,
            aspect: 1.0,
            wind: None,
        };
        assert!(tick(&mut [0.0], &[], config, &mut 1, &mut Vec::new()).is_err());
        let mut nodes = node(0.0, 0.0).to_vec();
        let config = ForceConfig {
            alpha: 1.0,
            center: 0.1,
            charge: -1000.0,
            link: 1.0,
            distance: 250.0,
            aspect: 1.0,
            wind: None,
        };
        assert!(tick(&mut nodes, &[0, 4, 0], config, &mut 1, &mut Vec::new()).is_err());
    }

    #[test]
    fn zero_distance_jiggle_is_deterministic() {
        let initial = [node(0.0, 0.0), node(0.0, 0.0)].concat();
        let mut first = initial.clone();
        let mut second = initial;
        let config = || ForceConfig {
            alpha: 1.0,
            center: 0.1,
            charge: -1000.0,
            link: 1.0,
            distance: 250.0,
            aspect: 1.0,
            wind: None,
        };
        tick(&mut first, &[], config(), &mut 1, &mut Vec::new()).unwrap();
        tick(&mut second, &[], config(), &mut 1, &mut Vec::new()).unwrap();
        assert_eq!(first, second);
    }

    #[test]
    fn non_finite_state_is_rejected() {
        let mut nodes = node(f64::NAN, 0.0).to_vec();
        let config = ForceConfig {
            alpha: 1.0,
            center: 0.1,
            charge: -1000.0,
            link: 1.0,
            distance: 250.0,
            aspect: 1.0,
            wind: None,
        };
        assert!(tick(&mut nodes, &[], config, &mut 1, &mut Vec::new()).is_err());
    }
}
