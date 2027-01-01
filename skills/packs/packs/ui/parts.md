# Open-source parts worth knowing

Use one when building it yourself would take longer than learning it. Install with the project's own package manager,
after the person's usual yes for a new dependency, and check the version and licence again: this list was checked on
January 2, 2027 against each package's own licence field or file.

## Free to use in any project

| Part | Good at | Weak at | Licence |
| --- | --- | --- | --- |
| [motion](https://github.com/motiondivision/motion) | Springs, layout changes and gestures in React and plain JS | Adds weight for a single fade, which CSS does | MIT |
| [anime.js](https://github.com/juliangarnier/anime) | Timelines and SVG drawing without React | | MIT |
| [lenis](https://github.com/darkroomengineering/lenis) | Smooth scrolling when scenes follow the scroll exactly | On an ordinary page it only gets in the way | MIT |
| [@paper-design/shaders](https://www.npmjs.com/package/@paper-design/shaders) | Ready shaders with no dependencies: dithering, halftone, paper, metal | Its mesh gradients are what everybody ships | Apache-2.0: keep its notice |
| [shaders](https://github.com/shader-effects-inc/shaders) | Effects that can be stacked, for several frameworks | A very large package: import single effects | MIT |
| [ogl](https://github.com/oframe/ogl) | Small WebGL layer for your own shader | You write the shader | Unlicense |
| [three.js](https://github.com/mrdoob/three.js) | Real 3D | Too much for one flat effect | MIT |
| [cobe](https://github.com/shuding/cobe) | A light globe with markers | Seen on many sites: needs a reason | MIT |
| [pretext](https://github.com/chenglou/pretext) | Measuring and laying out text without touching the page: text round shapes, long lists | | MIT |
| [number-flow](https://github.com/barvian/number-flow) | Figures that roll to a new value, in the reader's format | | MIT |
| [torph](https://github.com/lochie/torph) | A label that turns into another label | | MIT |
| [auto-animate](https://github.com/formkit/auto-animate) | Lists that add, remove and reorder, in one line | No control over the details | MIT |
| [use-gesture](https://github.com/pmndrs/use-gesture) | Drag, pinch and wheel in React | Last release in 2024 | MIT |
| [Base UI](https://github.com/mui/base-ui) | Accessible menus, dialogs and selects with no look of their own | You style all of it | MIT |
| [cmdk](https://github.com/pacocoursey/cmdk), [sonner](https://github.com/emilkowalski/sonner), [vaul](https://github.com/emilkowalski/vaul) | Command menu, toasts, bottom sheet | vaul: last release in 2024 | MIT |
| [uPlot](https://github.com/leeoniya/uPlot), [Observable Plot](https://github.com/observablehq/plot) | Fast time series; most other charts | | MIT, ISC |
| [liveline](https://github.com/benjitaylor/liveline) | A line that keeps moving with live data, in React | Early version | MIT |
| [Magic UI](https://github.com/magicuidesign/magicui) | Animated blocks to copy into a shadcn project | Used everywhere as it comes: change it | MIT |
| [dialkit](https://github.com/joshpuckett/dialkit) | Sliders to tune your own motion while you look at it | For development, not for shipping | MIT |

## Read the licence first

| Part | Why |
| --- | --- |
| [React Bits](https://github.com/DavidHDev/react-bits) | MIT with the Commons Clause: fine inside a site or product, not to sell the parts themselves. Don't put them in a template, kit or library somebody pays for |
| [GSAP](https://gsap.com/standard-license) | Free, also for commercial sites, but not open source: its licence bars use in visual animation builders that compete with Webflow's |
| [Aceternity UI](https://ui.aceternity.com/licence) | Allowed in finished products; no passing on the source, no templates for marketplaces |
| [p5.js](https://github.com/processing/p5.js) | LGPL-2.1: changes to p5 itself have to be shared |

Look at a part working before you choose it, then make it yours: change the easing, the amount and the colour until it
belongs to the subject. A part used as it comes is how pages end up alike.
