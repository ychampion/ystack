// Is this prompt asking for something people will look at? Pure, so it can be tested on real phrasings.

const VISUAL_VERB = /\b(?:visuali[sz]e|animate|illustrate|storyboard)\b/i
const MAKE = /\b(?:make|create|build|design|draw|render|simulate|generate|recreate|produce|show|explain|turn|redesign|polish|improve|want|need|give me|do)\b/i
const THING =
  /\b(?:3d|three\.?js|webgl|webgpu|shaders?|(?:3d |night |city |forest )?scenes?|animations?|animated|visuali[sz]ations?|visuals?|infographics?|illustrations?|simulations?|simulator|(?:mini|browser|video|arcade|platform|puzzle|small|simple|little)[- ]games?|game where|a game|posters?|motion graphics|explainers?|trailers?|short (?:film|video)|video of|ray[- ]?trac(?:er|ed|ing)|blender|landing page|website|web page|home ?page|hero (?:section|image)|dashboards?|(?:bar|line|pie|area) charts?|charts?|diagrams?|svg (?:of|art|illustration)|artwork|interactive (?:page|demo|explanation|map|model))\b/i
const HOW_IT_WORKS = /\b(?:show me|help me (?:see|picture|visuali[sz]e))\b[^.?!\n]{0,60}\bhow\b/i
/** Work on code that happens to be visual: a push would only slow it down. */
const NOT_LOOKS =
  /\b(?:typo|rename|refactor|unit tests?|failing tests?|type ?errors?|lint|bump|upgrade|revert|merge|rebase|deploy|stack ?trace|crash(?:es|ed|ing)?|bug|race condition|memory leak|api|endpoint|schema|migration|why (?:is|does|did|do|are)|what (?:is|does|do|are)|review|explain (?:this|the) code)\b/i
/** The person set their own limit: a quick or rough version is what they want. */
const QUICK = /\b(?:quick(?:ly)?|rough|draft|placeholder|wireframe|minimal|simple as possible|just a sketch|don['’]?t (?:polish|overdo))\b/i

export function isVisualRequest(text: string): boolean {
  if (QUICK.test(text) || NOT_LOOKS.test(text)) return false
  return VISUAL_VERB.test(text) || HOW_IT_WORKS.test(text) || (MAKE.test(text) && THING.test(text))
}

export const PUSH = [
  'visual-push: this asks for something people will look at. Make visuals look better than a first version.',
  "Get a rough one working end to end, then spend most of the work looking at it: render it, open the pictures, zoom in, use it the way the person would, fix whatever looks worst, and look again. When you think it is done, treat that as the first draft: have a fresh subagent who sees only the rendered pictures and the request critique them like a picky expert, then take another full pass.",
  "Take the rounds it needs; there is no limit unless the person set one. In a project with its own design system, match that first. At the end, say what is still weak. The visualize skill has the method (taste, for pages and app screens).",
].join('\n')
