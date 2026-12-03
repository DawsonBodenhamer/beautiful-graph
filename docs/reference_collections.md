# Reference Collections

To keep an imported collection out of Beautiful Graph, add this property at the top of its `index.md`:

```yaml
---
graph_source: external
---
```

The collection and its contents stay available in Obsidian. They are omitted from Beautiful Graph, including search results and graph links. Other folders remain visible.

Remove the property to show the collection again. The graph updates automatically.
