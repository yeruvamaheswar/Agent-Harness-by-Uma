# Wave-lane diagrams (all repos)

- The user's standing preference (2026-11-17): every plan, progress, handoff and final report that has slices, waves, phases or parallel work leads with a wave-lane diagram. Use it in every thread where it applies.
- Render it in the host: T3 `html_preview`, then `html_render`. Use theme variables only. No page background and no outer card.
- Layout: a legend of colored squares at the top, one per model and effort, plus "You" for user steps. Then one row per wave: a short label on the left ("Wave 1", "8 to 10"), then one rounded filled box per slice that shares the row width.
- Box text: the slice number in bold, then a short name. Add " · running", " · verified" or " · blocked" when that is the state.
- Box color: the model and effort that owns the slice (`--chart-1` to `--chart-5`). User steps use `--warning`. Set the text color on every filled box.
- Each box is a button with `popovertarget` that opens a TL;DR: the model, the effort, and the reason for that choice. No script.
- Work without waves: one row per phase or step group, same style.
- In a host that cannot render HTML, use one Mermaid diagram and set the text color on every filled box.
