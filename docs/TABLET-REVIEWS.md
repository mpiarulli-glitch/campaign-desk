# Tablet and persistent review tools

Pin feedback, Highlight copy, and General feedback live in a sticky toolbar alongside the review content, rather than inside the short progress header. The toolbar follows the page for the full review and sticks within the automation review dialog. Reviewed feedback remains governed by the existing account permissions and name requirements.

The app navigation becomes a labelled drawer through tablet widths. Tablet review layouts reduce nested preview and sidebar scroll regions; touch devices get larger controls, readable form text, and a docked feedback composer. Pointer movement and cancellation distinguish a scrolling gesture from a pin tap, without preventing normal vertical scrolling or pinch zoom.

The review page uses horizontal overflow clipping rather than a hidden-overflow body scroll container, so sticky controls actually follow the viewport. Browser checks covered phone, iPad portrait/landscape, and desktop viewport sizes, including opening General feedback while scrolled. Physical iPad keyboard and Apple Pencil behavior still depend on browser/device input behavior; no device-specific capabilities are required.
