// When to point Claude at which skill, for the ystack-cloud plugin. Copied into the plugin as
// scripts/triggers.mjs by build-cloud.mjs. Runs on the person's message only, locally, with no model.
//
// Two steps. `pick` names a skill when the wording is clear. Wording alone finds only about half of them, so
// `isWork` says whether a message is worth showing Claude the short index of skills once, to choose from itself.
// Measured in claude/docs/cloud.md.
//
// Each skill has `use` (what the pointer says it is for) and `when`: a list of tests, any of which is enough.
// A test is a pattern, or a list of patterns that must all be in the message. Write for precision: a missed
// skill is still in the index, a wrong pointer is noise in every later call.

const w = s => new RegExp(`\\b(?:${s})\\b`, 'i')

const AGENT = w('agents?|subagents?|claude|cursor|codex|llm|ai')
const RULES = w('claude\\.md|agents\\.md|system prompt|skill\\.md|cursor ?rules|rules file')
const AGAIN = w('again|every (?:time|week|month|day|friday|monday|sprint|release|night)|each (?:time|week|month|friday|monday)|weekly|nightly|monthly|recurring|(?:second|third|2nd|3rd|fourth) time|keeps?|always|twice|times now')
const LIVE = w('prod|production|live|zero[- ]?downtime|downtime|(?:can\\W?t|cannot|without) (?:go(?:ing)? down|taking .{0,20} down)|million|\\d+ ?(?:m|mio|million|k) (?:rows|docs|documents|records|users)|rolling deploy|old versions?|pods?|no maintenance')
const SCHEMA = w('columns?|schema|tables?|collections?|fields?|backfill|not null|foreign key|enum|index(?:es)?|partition|primary key|uuid')
const SLOW = w('slow|slower|sluggish|laggy|lag|takes? (?:about |like |over |almost )?\\d+ ?(?:s|sec|secs|seconds?|m|min|mins|minutes?|ms|hours?)|p9[59]|latency|throughput|fps|memory (?:peaks?|usage|leak)|out of memory|oom|too long|speed (?:it |this |that )?up|faster|times? out')
const FIXISH = w('get it|needs? to be|need(?:s|ed)? (?:it )?(?:under|below)|make|fix|improve|reduce|cut|bring|down to|under \\d+|below \\d+|why|optimi[sz]e|speed|faster|profile')
const REVIEWISH = w('review(?:s|ed|ing|er)?|catch(?:ing)?|merge(?:d|s)?|go(?:es)? in without|prs?')

export const TRIGGERS = {
  'agent-writing': {
    use: 'briefs, CLAUDE.md and skills agents follow',
    when: [
      [RULES, w('write|rewrite|cut|trim|shorten|clean|fix|ignores?|skips?|lines|follow|update|better|start|draft|add')],
      [w('agents?|subagents?'), w('brief|what (?:i|to|should i) (?:should )?(?:send|tell|give)|instructions?|prompt'), w('write|draft|send|tell|give|rewrite|better')],
      [w('ignor(?:es|ing|ed)|skips?|(?:does|do)(?:n\\W?t| not) (?:listen|follow)'), w('claude|agents?'), w('rules?|instructions?|told|prompt|file')],
    ],
  },
  arena: {
    use: 'several attempts, best one kept',
    when: [
      [w('(?:two|three|four|2|3|4|few|several|couple(?: of)?|multiple|different|both) (?:\\w+ ){0,2}(?:ways|versions|attempts|approaches|takes|agents|solutions|implementations|options|tries|variants)'), w('best|winner|compare|score|pick|keep|against each other|separately|independent(?:ly)?|without seeing|in parallel')],
    ],
  },
  'blast-radius': {
    use: 'what a change can break elsewhere',
    when: [
      w('what (?:else )?(?:could|can|might|would|will|does) (?:this |it |that )?(?:break|blow up|go wrong|be affected)|(?:who|what)(?:\\W?s| is| else| will| would)? (?:gonna |going to )?(?:gets? |be )?(?:hurt|break|affected|depends? on|relies on|rely on|calls?|uses?) .{0,30}(?:if|by|this|when)|side effects? of|safe to (?:remove|delete|drop|change|merge|kill|rename|ship)|anything (?:else )?(?:still )?(?:using|depend(?:s|ing)? on|rel(?:y|ies|ying) on)|who else (?:uses|calls)'),
      [w('remov(?:e|ing)|delet(?:e|ing)|drop(?:ping)?|chang(?:e|ing)|kill(?:ing)?|renam(?:e|ing)|swap(?:ping)?|upgrad(?:e|ing)|bump(?:ing)?'), w('before (?:i|we) (?:kill|remove|delete|drop|merge|ship|change|do|push|touch)|not (?:100% )?sure|nobody (?:should|uses)|check (?:first|what|who|if)|scared|worried|nervous|afraid'), w('break|check|use[sd]?|using|depends?|else|anyone|nobody|affected|impact|calls?|scared|worried|nervous|afraid')],
    ],
  },
  chores: {
    use: 'recurring upkeep by an agent',
    when: [
      [w('every (?:week|month|day|friday|monday|night|morning|sprint)|each (?:week|month|friday|monday|night|morning|sprint)|weekly|nightly|monthly|recurring|on a schedule|by itself|while i sleep|overnight|cron'), w('agent|claude|routine|unattended|alone|automatically|by itself|on its own|while i sleep'), w('clean(?:up|s|ing)?|delet(?:e|ing)|remov(?:e|ing)|unused|dead code|coverage|size|warnings?|lint|todo|stale|flags?|under|below|down|deps|dependencies|maintenance|tidy|grows?|shrink')],
    ],
  },
  'codebase-design': {
    use: 'where to cut modules, what to hide',
    when: [
      [w('interface|api|public methods?|module|class|service|boundar(?:y|ies)|seam|abstraction|layers?|coupl(?:ed|ing)|god (?:object|class)|package'), w('how should (?:this|it|we)|where (?:would|should|do) (?:you|we|i)|too (?:many|big|much)|every caller|has to know|split (?:it|this|up)|design|redesign|restructure|look instead|leaks?|tangled|tightly|shape'), w('callers?|swap|test|know|methods?|design|split|cut|instead|hide|structure|coupl(?:ed|ing)|depend(?:s|ency|encies)?|responsib\\w+|boundar(?:y|ies)|interface')],
      [w('can\\W?t (?:unit )?test|hard to test|impossible to (?:unit )?test|untestable'), w('without|anything|because|mock|spin(?:ning)?|swap|cut')],
    ],
  },
  'debug-loop': {
    use: 'hard bug: reproduce, failing test, bisect',
    when: [
      [w('bug|broken|breaks|fails?|failing|failed|wrong|crash(?:es|ed|ing)?|off by|error|corrupt(?:ed|s)?|hangs?|stuck|missing|disappear(?:s|ed)?|duplicate[sd]?|regression|exception|segfaults?|deadlock'), w('was (?:green|working|fine|ok)|used to work|worked (?:yesterday|last|before|on|until)|(?:its|it\\W?s|is|came|come|comes) back|already (?:tried|fixed)|tried (?:everything|already)|fixed? (?:it )?(?:twice|two|three|again)|"?fixed"? (?:it|this) (?:twice|already)|no idea why|can\\W?t (?:figure|find|reproduce|work out)|(?:cannot|cant) (?:figure|find|reproduce)|repro(?:duce)?\\b.{0,60}|root cause|for (?:hours|days)|since (?:the |last |friday|monday|tuesday|wednesday|thursday|yesterday)|only (?:happens|when|on|in)|sometimes|randomly|out of nowhere|makes no sense|driving me|stumped')],
      w('git bisect|which commit (?:broke|caused|introduced)|find (?:out )?(?:the )?(?:real |actual )?(?:root )?cause'),
    ],
  },
  'dep-upgrade': {
    use: 'upgrade dependencies safely',
    when: [
      w('npm audit|cargo audit|pip-audit|dependabot|renovate|outdated (?:packages|deps|dependencies)|(?:update|upgrade|bump) (?:all |our |the |my )*(?:deps|dependencies|packages|libs|libraries|gems|crates)|breaking changes? (?:in|from|between)'),
      [w('upgrade|update|move|migrate|bump|still on|stuck on|get (?:us|this|it) (?:on|to|off)|have to be on|go(?:ing)? (?:from|to)'), /(?:\bv?\d+(?:\.\d+)*(?:\.x)?\b.{0,40}\b(?:to|->|→|and have to be on|before)\b.{0,20}\bv?\d+(?:\.\d+)*)|\b(?:major|latest|newest)(?: version)?\b/i, w('react(?: native)?|next(?:\\.?js)?|node|python|django|rails|vue|angular|spring(?: boot)?|postgres|typescript|eslint|vite|webpack|tailwind|expo|flutter|kotlin|gradle|pydantic|sqlalchemy|numpy|pandas|torch|pytorch|tensorflow|laravel|php|java|go|rust|ruby|swift|sdk|jest|vitest|prisma|electron|terraform|kubernetes|k8s|airflow|spark|package|library|lib|dep(?:endency)?')],
    ],
  },
  'design-principles': {
    use: 'the rules you decide by',
    when: [
      w('(?:design|engineering|project|product|guiding|our) principles|principles\\.md|(?:write|note|put) down (?:how|why) (?:we|i) (?:decide|choose|pick)|how (?:we|i) (?:decide|make decisions|choose)'),
      [w('agents?|claude|you|new (?:people|hires?|devs?)'), w('decid(?:e|es|ing)|choos(?:e|es|ing)|call|calls|judg(?:e|ment)'), w('without (?:me|asking)|on (?:its|their|your) own|like (?:i|we) (?:would|do)|same way|stop asking|keeps? asking|asks? me'), w('write|rules?|page|doc(?:ument)?|principles?|down|figure out|learn')],
    ],
    not: [w('uncertainty principle|agree on terms')],
  },
  'domain-modeling': {
    use: 'agree on terms, record decisions',
    when: [
      w('glossary|ubiquitous language|domain model|\\badrs?\\b|decision record|docs/adr'),
      [w('same thing|mean(?:s|ing)? (?:different|the same)|call (?:it|them|this)|names? for|terminology|wording|naming|words?'), w('settle|agree|write (?:them|it) down|consistent|everyone|one word|which (?:one|word|name)|confus(?:ed|ing)|pick one|stick'), w('code|ui|team|we|support|docs|sales|product')],
    ],
  },
  'empirical-research': {
    use: 'should we do this? test first',
    when: [
      [w('should (?:we|i)|is (?:it|this|that) (?:even |really |actually )?worth|worth (?:it|doing|adding|switching|building)|would (?:it|this|that|\\w+) (?:even |really |actually )?(?:help|make a difference|matter|pay off)|does (?:it|this|that) (?:even |really |actually )?(?:help|make sense)'), w('try|test(?: it)?|experiment|measure|numbers?|evidence|prove|proof|data|real(?:ly)?|actually|before (?:we|i)|bench(?:mark)?|find out')],
      w('(?:try|test) it (?:out )?before (?:we|i) (?:commit|build|decide|say)|run (?:a|an) (?:small |quick |little )?experiment'),
    ],
    not: [w('should (?:we|i) (?:run|rerun|commit|push|merge|use) (?:the |a )?(?:tests?|this|it|now)$')],
  },
  'eval-judge': {
    use: 'grader that matches your judgment',
    when: [
      [w('score|grade|grader|judge|rate|rating|eval(?:s|uate)?|evaluation|label(?:s|led)?|mark'), w('outputs?|answers?|responses?|repl(?:y|ies)|bot|chatbot|summar(?:y|ies)|prompt|model|llm|transcripts?|runs|generations?'), w('agree|match(?:es)?|like (?:i|me)|by hand|myself|read(?:ing)? (?:them )?all|automatic(?:ally)?|good|better|bad|quality|manually|trust')],
      [w('changed|tweaked|new|updated'), w('prompt'), w('better|worse|how do (?:i|we) know|regress(?:ed|ion)?|compare')],
    ],
  },
  'eval-loop': {
    use: 'make a repeated task a proven skill',
    when: [
      [w('skills?|skill\\.md'), w('make|turn|create|write|test|fires?|trigger(?:s|ed|ing)?|kicks? in|used|picked|works?|better|eval'), w('claude|agents?|\\.claude|workflow|it|this|session|prompt')],
      [w('(?:next time|from now on|so (?:that )?you|remember how)'), w('same (?:dance|thing|steps|process)|every time|\\d+ times|again|repeat(?:ed)?|always do'), w('know|do it|yourself|how')],
    ],
  },
  'flaky-test': {
    use: 'test that fails only sometimes',
    when: [
      w('flak(?:y|es|ey|iness)|heisenbug'),
      [w('tests?|specs?|ci|suite|e2e|pipeline|build|github actions|test_\\w+|Test\\w+'), w('sometimes|intermittent(?:ly)?|random(?:ly)?|re-?run|1 (?:of|in|out of) \\d+|one in \\w+|now and then|every (?:few|other)|on my machine|locally (?:it )?(?:always )?(?:passes|works|green)|passes locally|only (?:in|on) ci|half the time|occasionally|once in a while'), w('fail(?:s|ed|ing|ure)?|red|green|pass(?:es|ed)?|breaks?|timeouts?|times? out')],
    ],
    not: [w('label|marker|decorator|what does|what\\W?s that')],
  },
  grill: {
    use: 'question a plan, then spec and tickets',
    when: [
      w('poke holes|stress[- ]test (?:this|the|my|our) (?:plan|idea|design)|what am i missing|tell me what (?:i\\W?m|im|i am) missing|ask me (?:whatever|anything|questions?|everything)|challenge (?:this|my|the) (?:plan|idea|design|assumptions?)|devil\\W?s advocate|play devil|go (?:through|thru) the decisions|talk (?:me )?(?:through|thru) (?:the )?(?:decisions|design|plan)'),
      [w('before (?:i|we|you) (?:start|build|code|write|begin|commit)|havent thought|haven\\W?t (?:really )?thought|not sure (?:yet )?(?:how|what|about)|thinking (?:of|about)|heres what|here\\W?s (?:what|my|the)|my plan|the plan'), w('tickets?|spec|questions?|decisions?|missing|holes|wrong with|split it|sanity check|feedback'), w('plan|idea|feature|build|design|add|want|mode|system|app')],
    ],
  },
  guardrails: {
    use: 'make a repeated mistake fail the build; PR review rules',
    when: [
      [w('fail (?:the |our )?(?:build|ci|lint)|lint(?:er)? rule|eslint rule|semgrep|ban|forbid|disallow|block (?:it|this|that|prs?)|never (?:again|happen)|doesn\\W?t happen again|does not happen again|so (?:it|this|that) (?:can\\W?t|doesn\\W?t|never|cannot)|(?:can|could) (?:something|we|ci) (?:just )?(?:catch|stop|prevent|fail)|prevent'), w('again|second|third|twice|times|everyone|someone|somebody|people|agents?|keeps?|review|next time|whole class|ever')],
      [w('(?:agent|ai|claude|bot|generated)(?:\\W?s)? (?:\\w+ ){0,2}(?:prs?|pull requests?|code|changes)|prs? (?:from|by) (?:the )?(?:agents?|ai|claude|bots?)'), w('without (?:me|review|a human|anyone)|merge (?:its|their|by)|self[- ]merge|auto[- ]?merge|which (?:ones|prs)|need(?:s)? (?:a )?(?:human|review)|only human|allowed|let|trust|safe(?:ly)?')],
    ],
  },
  'idea-scout': {
    use: 'what to build, from live complaints',
    when: [
      [w('complain(?:s|ing|ts?)?|annoy(?:s|ed|ing)?|struggl(?:e|es|ing)|hate|frustrat(?:ed|ing|ions?)|pain ?points?|ask(?:ing)? for|wish(?:es)?|missing'), w('people|users|devs|developers|everyone|teams|founders|customers|reddit|hacker news|hn|twitter|github'), w('build|product|make|idea|startup|lately|right now|rn|these days|recent(?:ly)?|links?')],
      w('what (?:should|could|can) (?:i|we) build|(?:find|give|need|want|looking for|get) (?:me |us )?(?:a |an |some )?(?:\\w+ )?(?:startup|product|side project|saas|business|hackathon|weekend) ideas?|side project|what to build next|gap in the market'),
    ],
  },
  'launch-security': {
    use: 'mail records, open ports, safe laptops',
    when: [
      w('dmarc|dkim|spf records?|email spoof(?:ing|ed)?|hardenize|mxtoolbox|ufw|quad9|nextdns'),
      [w('e-?mails?|mails?|newsletters?|invoices?|receipts?'), w('spam|junk|spoof(?:ed|ing)?|bounc(?:e|es|ed|ing)|pretend(?:s|ing)?|phishing|deliverab\\w+|never arrives?|not arriving|from our own|fakes? (?:from|in our name)')],
      [w('(?:with|via|through|to|use|using|on) (?:resend|loops|ses|amazon ses)'), w('e-?mails?|mails?|newsletters?|invoices?|receipts?')],
      [w('postmark|sendgrid|mailgun|mailchimp|google workspace|nodemailer|smtp'), w('set ?up|add|hook up|connect|send|wire|integrate|switch|mov(?:e|ing)|use')],
      [w('domain|dns'), w('bought|buy|new|connect|hook(?: it)? up|point(?:ing)?|set ?up|attach'), w('site|app|vercel|cloudflare|netlify|mail|email|server|box|vps|launch|live|up')],
      [w('vps|droplet|hetzner|ec2|fresh (?:ubuntu|debian|server|box)|server|box|machine'), w('open|expose[ds]?|lock(?:ed)? ?down|harden|firewall|whole internet|public(?:ly)?|reachable|safe|secure|go(?:es|ing)? live|before i point|set ?up|fresh|new'), w('ports?|firewall|internet|ssh|safe|secure|deploy|vps|droplet|hetzner|postgres|redis|database|domain')],
      [w('laptops?|macbooks?|my (?:mac|pc|computer)'), w('secur\\w+|safe(?:ly)?|lock(?:ed)? ?down|firewall|hacked|cafes?|airport|public wi-?fi|new (?:hires?|people|starters?)')],
    ],
    not: [w('bump|upgrade|typo|template|dark mode|copy for|button|css|required|column|lookup field|mock|seed|fixtures?|domain (?:layer|logic|entity|model|events?|objects?)')],
  },
  'migrate-to-rust': {
    use: 'port a codebase to Rust',
    when: [[w('rust'), w('port|rewrite|migrate|move|convert|translate|(?:whole|entire|all).{0,30}(?:in|to)|redo|reimplement')]],
    not: [w('explain|what does|newbie|learn(?:ing)?')],
  },
  'migration-plan': {
    use: 'schema or data change, no downtime',
    when: [
      w('expand (?:and|/|-) ?contract|dual[- ]writ(?:e|es|ing)|online (?:schema )?migration|zero[- ]?downtime (?:migration|schema|deploy)'),
      [SCHEMA, w('split|rename|change|convert|drop|merge|move|migrate|switch|add|turn|store|want|replace|make'), LIVE],
      [w('migrat(?:e|ion|ing)|move|switch'), w('postgres|mysql|mongo(?:db)?|dynamo(?:db)?|database|db|redis|elasticsearch|s3|bigquery|snowflake'), LIVE],
    ],
  },
  'perf-loop': {
    use: 'make it faster, measured',
    when: [[SLOW, FIXISH, w('endpoint|api|page|query|queries|load(?:s|ing)?|start(?:s|up)?|boot|render(?:s|ing)?|job|script|build|test|function|loop|level|screen|app|request|response|import|export|import(?:er)?|pipeline|command|cli|training|inference|memory|cpu|/\\w+|it|this')]],
    not: [w('timeout(?: value| setting)|animation|transition|flak(?:y|es)|deadline')],
  },
  postmortem: {
    use: 'incident write-up',
    when: [
      w('post[- ]?mortem|incident (?:report|review|write-?up|doc|timeline)|\\brca\\b|root cause analysis'),
      [w('was down|were down|went down|outage|incident|lost (?:the )?(?:prod|data|\\w+ data)|took (?:down|out)|deleted (?:the )?prod|downtime|sev ?[0-3]|broke prod|paged'), w('write|writing|write-?up|doc(?:ument)?|timeline|what happened|how (?:we|it) (?:got|happened)|report|summary|lessons|explain to|team|customers')],
    ],
  },
  pr: {
    use: 'pull request description',
    when: [
      [w('pr|prs|pull request|mr|merge request'), w('descriptions?|body|write ?up|summary|explain(?:s|ing)? why|title')],
      w('(?:open|create|raise|make|put up|submit) (?:a |the |me a )?(?:draft )?(?:pr|pull request|mr)'),
    ],
    not: [w('which pr|what pr|list|number')],
  },
  'pr-proof': {
    use: 'run the change, attach proof to the PR',
    when: [
      [w('pr|pull request|merge request|review(?:er|ers)?|approve|before i open'), w('record(?:ing)?|screenshots?|video|gif|proof|prove|evidence|output|before and after|timings?|really work(?:s|ing)|for real|show (?:it|that it) works|see(?:s)? (?:it|the .{0,40}) work(?:s|ing)?|trace')],
    ],
  },
  'project-goals': {
    use: 'measures of success',
    when: [
      w('goals\\.md|what (?:does )?(?:success|good|done|winning) (?:looks?|means?)|success (?:metrics?|criteria|measures?)|north star|(?:project|our) (?:goals|kpis|metrics)|okrs?'),
      [w('know|tell|see|track|measure|prove'), w('working|works|better|worse|improving|closer|progress|succeed(?:ing)?|on track|moved'), w('whether|if|are we|how (?:do|would|will|can)|number|metrics?|measures?|each part|every part|over time|since'), w('project|product|part|parts|app|we|it|library|service|repo|feature')],
    ],
    not: [w('goal(?:s)? (?:page|table|card|button|column|field)')],
  },
  prototype: {
    use: 'throwaway version to try an idea',
    when: [
      w('proto(?:type|typing)|throw ?away|mock ?up|quick and dirty|knock up|spike|proof of concept|\\bpoc\\b'),
      [w('rough|quick(?:ly)?|fake(?: data)?|clickable|click (?:through|around)|just to (?:see|feel|try)|not hooked up|doesn\\W?t need to (?:work|be)|doesnt need to (?:work|be)|before (?:we|i) (?:build|commit)'), w('feel(?:s)?|see (?:if|how|whether|which)|makes sense|try|which (?:one|works)|throw|play with|looks? like'), w('screen|flow|ui|page|version|state|logic|idea|layout|form|onboarding|wizard')],
    ],
  },
  recall: {
    use: 'where earlier work stands',
    when: [
      w('where (?:did|was|were|are) (?:i|we)(?: at)? (?:leave|left|off|with|on|at)|where (?:did )?(?:i|we) (?:leave|left) off|catch me up|what was (?:i|we) (?:in the middle of|doing|working on)|(?:back|returning) (?:after|from) .{0,30}(?:vacation|holiday|break|weeks?|days?|leave|trip)|(?:pick(?:ing)? (?:this|it) (?:back )?up|picking up where)|what(?:\\W?s| is| was) (?:still )?(?:left|the status|the state)(?: of| on| with| to do)?|(?:another|other|previous|last|old|earlier) session (?:did|was|got|had)|status of (?:the|my|our)'),
    ],
    not: [w('git status|precision')],
  },
  'release-notes': {
    use: 'what changed, for users',
    when: [
      w('release notes?|what\\W?s new|whats new|patch notes'),
      [w('changelog|sum up|summari[sz]e|write|announce(?:ment)?|tell (?:the )?(?:users|customers)|e-?mail'), w('(?:since|after|between|from) (?:v|version |the last |last |our last )?(?:\\d|release|tag|version)|new (?:version|release)|this release|shipped|shipping'), w('users?|customers?|people|clients?|release|version|v\\d|changelog|notes')],
    ],
    not: [w('divider|link|footer|button|modal|typo|should be /')],
  },
  'repo-map': {
    use: 'one-page map of a new codebase',
    when: [
      w('(?:how|what)(?:\\W?s| is| does) (?:this|the) (?:repo|codebase|project|thing) (?:is )?(?:put together|structured|organi[sz]ed|laid out|work|do)|(?:overview|tour|map|walk ?through) of (?:this|the) (?:repo|codebase|project|code)|understand (?:this|the) (?:repo|codebase|project)|new to (?:this|the) (?:repo|codebase|project)|whats? what'),
      [w('just (?:joined|cloned|inherited|got|started)|cloned|inherited|taking over|took over|first day|handed (?:me|this)|never seen|unfamiliar|thrown in|new (?:here|on the team)|onboard(?:ing)?'), w('repo|codebase|project|code|readme|engine|service|team|app|monorepo'), w('overview|how|where|what|start|understand|explain|no (?:readme|docs|idea)|map|structure|works?|build')],
    ],
    not: [w('Traceback|ModuleNotFound|npm ERR')],
  },
  research: {
    use: 'answer from primary sources, saved in repo',
    when: [
      [w('find out|look up|look into|research|investigate|check|dig into|does|do|what are|which|how do'), w('official|docs?|documentation|primary source|real rules|exact|limits?|spec|sources?|not blog(?: ?posts?)?|links?|rfc|changelog|pricing|terms'), w('save|notes?|write (?:it|up|down)|in (?:the )?(?:repo|docs)|docs/|markdown|\\.md|link to|summary|with (?:links|sources|citations)')],
    ],
  },
  'secure-diff': {
    use: 'security check of your diff',
    when: [
      [w('secrets?|keys?|tokens?|credentials|passwords?'), w('staged|diff|commit(?:ted|s)?|leave|left|leak(?:ed|s)?|public|push(?:ing)?|repo'), w('did|any|check|scan|before|leave|left|make sure|see if')],
      [w('abuse[ds]?|exploit(?:ed|able)?|attack(?:er|ed)?|inject(?:ion|ed)?|xss|ssrf|csrf|idor|security|secure|vulnerab(?:le|ility|ilities)|holes?|hack(?:ed)?|malicious|unsafe|bypass'), w('push(?:ing)?|diff|commit|merge|pr|before|added|wrote|just|changes?|endpoint|route|upload|this|my'), w('check|look|review|anything|any|is|are|can|could|scan|see|safe|spot')],
    ],
    not: [w('tab|threat model|section|docs/')],
  },
  tdd: {
    use: 'failing test first',
    when: [
      w('tdd|test[- ]first|test[- ]driven|red[- ]green|tests? (?:before|first)|start (?:with|from) (?:a |the )?(?:failing )?tests?|begin (?:with|from) (?:a |the )?(?:failing )?tests?|(?:write|see) (?:the |a )?(?:failing )?tests? (?:first|before|fail)|failing test (?:first|before)'),
      [w('tests?'), w('first|before (?:anything|the code|you|any|writing|touching|implement\\w*)'), w('write|start|then|fail(?:s|ing)?')],
    ],
    not: [w('skip|run (?:the )?tests? (?:first|before)|run tests')],
  },
  'threat-model': {
    use: 'what to protect, from whom',
    when: [
      w('threat model(?:l?ing)?|security\\.md|attack surface'),
      [w('who (?:would|could|might) (?:want|try|attack|get)|what (?:we|i|do we|to|needs?) (?:\\w+ )?(?:need to )?protect|(?:is and isn\\W?t|is and isnt|counts? as|not) (?:a |an )?(?:concern|risk|issue|problem|vuln\\w*)|by design|out of scope|trust boundar(?:y|ies)|sensitive|patients?|medical|health|kyc|bank'), w('security|ssrf|attack(?:er)?|protect|abuse|risk|concern|worry|hack\\w*|breach|want'), w('write|docs?|down|once|together|document|think|sit down|project|start(?:ing)?')],
    ],
  },
  unhobble: {
    use: 'cut agent rules that no longer help',
    when: [
      [w('hooks?|rules?|claude\\.md|~/\\.claude|\\.claude|settings|setup|prompts?|rituals?|skills?|agents?|workflow'), w('dead weight|still need|(?:do|does) (?:we|i|it) (?:still )?(?:need|matter)|any of it|anymore|old models?|older models?|wrote (?:in|for|back)|from the \\w+ ?[\\d.]* days|for (?:sonnet|opus|gpt|haiku)|out ?dated|too (?:many|much)|bloat(?:ed)?|bill|tokens|cost|slower|overkill'), w('model|opus|sonnet|fable|haiku|gpt|claude|agents?|202\\d|switched|new')],
    ],
  },
  wizard: {
    use: 'script that walks a person through setup',
    when: [
      [w('script|cli|terminal|something|tool|wizard'), w('walks?|takes?|guides?|step by step|one (?:by one|at a time)|tells? (?:me|them|you|people)|asks?|prompts?'), w('tokens?|keys?|secrets?|credentials?|certificates?|certs?|accounts?|oauth|dns|console|dashboard|sign ?up|set ?up|env|click|values?')],
    ],
    not: [w('disabled|button on step|next button')],
  },
}

const hits = (test, text) => (Array.isArray(test) ? test.every(r => r.test(text)) : test.test(text))

/** What the person typed: pasted code, logs, tags and links say little about what they want done. */
export function gist(prompt) {
  let t = String(prompt ?? '')
  t = t.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/<[^>\n]{1,300}>/g, ' ').replace(/https?:\/\/\S+/g, ' ')
  // Lines that look like a log, a stack trace or a diff.
  t = t.split('\n').filter(l => !/^\s*(at |File "|\+|-{3}|@@|>|\d{4}-\d\d-\d\d|\[\d|Traceback|[A-Z]+:\s)/.test(l)).join('\n')
  return t.length > 2400 ? `${t.slice(0, 1600)}\n${t.slice(-800)}` : t
}

/** The skills a message calls for, best first, at most `max`. */
export function pick(prompt, { max = 2, skip = [] } = {}) {
  const text = gist(prompt)
  if (text.trim().length < 12) return []
  const found = []
  for (const [name, t] of Object.entries(TRIGGERS)) {
    if (skip.includes(name) || (t.not ?? []).some(r => r.test(text))) continue
    const n = t.when.filter(test => hits(test, text)).length
    if (n > 0) found.push({ name, n })
  }
  return found.sort((a, b) => b.n - a.n).slice(0, max).map(f => f.name)
}

// isWork leans towards yes: the index costs a session one short list, once, while silence means a skill nobody
// uses. So it looks for signs that a message is everyday, and anything else counts as work.

const LEAD = "^\\W*(?:(?:hey|hi|ok|okay|k|now|also|and|then|so|but|please|pls|plz|just|maybe|quick(?: one| q)?|btw|can (?:you|u|we)|could (?:you|u)|would (?:you|u)|will (?:you|u)|lets|let\\W?s|i (?:want|need) (?:you|u) to|prrl)\\W+)*"
const lead = s => new RegExp(`${LEAD}(?:${s})\\b`, 'i')

// Answers, nudges and thanks.
const REPLY = lead("y|ye|yes|yep|yeah|yea|ya|yup|no|nope|nah|not (?:now|that|what|yet|the)|ok|okay|okey|sure|fine|cool|nice|great|good|perfect|awesome|thanks?|thx|ty|tysm|lgtm|looks (?:good|fine|ok)|wait|stop|hold on|hmm+|continue|go(?: ahead| on)?|keep going|next(?: one)?|do (?:it|that|the (?:first|second|same|other|css|next))|never ?mind|nvm|undo|revert|skip|leave|idk|you decide|u decide|all good|done|ship it|approved?|first one|second one|option \\w+")
// Openings of a small edit, a command or a git chore.
const SMALL = lead("add|rename|change|move|make (?:the|it|that|this|a (?:new )?(?:branch|folder|file)|new branch)|put|set (?:the|it|up a (?:folder|branch))|remove|delete|drop|show|hide|print|translate|convert this|create (?:a|an|the|new)|run|rerun|re-run|start|restart|kill|install|uninstall|open|close|commit|amend|push|pull|merge|rebase|squash|stash|cherry ?pick|tag|checkout|check out|switch to|git|npm (?:run|i|install|ci|test)|bun (?:run|test|add)|docker (?:ps|compose|images)|tail|cat|ls|cd|clear|seed|copy|paste|send|link|assign|reply|bump (?:the )?version|fix (?:the )?(?:typo|spacing|indent\\w*|lint|import)|center|align|sort|swap|replace|use|format|lint|comment|uncomment|log|dont|don\\W?t|do not|write (?:a|one|the) (?:one|commit|line)")
// Quick questions, answered by looking once.
const ASK = lead("what(?:\\W?s| is| are| does| do| did| was| port| version| time| node| branch| about)?|whats|which|where(?:\\W?s| is| are)?|wheres|who(?:\\W?s| is)?|when|how (?:do|to|can) i|how (?:many|much|long|big|old)|is|are|was|were|did|do|does|has|have|can i|should (?:it|this|that)|why (?:is|are|do|does|did)|any (?:news|update)")
// Small things on a screen.
const LOOKS = w("button|btn|modal|navbar|footer|header|sidebar|tooltip|toast|font|colou?rs?|logo|icon|padding|margin|\\d+ ?px|spinner|placeholder|label|dropdown|toggle|checkbox|heading|column|typo|dark mode|hover|border|align(?:ed|ment)?")

// Plain statements of a small fix: "x is hardcoded, put it in y", "tests are green, merge pls".
const PLAIN = /[,.;]\s*(?:so |then |pls |please |just )*(?:add|put|merge|swap|change|fix (?:it|that)|remove|delete|log|copy|move|rename|only|start with)\b/i

// Words that say more is going on, whatever the opening.
const WORK = w([
  "bugs?|broken|crash\\w*|fails? (?:on|in|when|every|again|random\\w*)|keeps? \\w+ing|hangs?|freez\\w+|corrupt\\w*|deadlock|race condition|regression|5\\d\\ds?|randomly|sometimes|weird|no clue|no idea|cause|bisect",
  "slow(?:er|ly|ness)?|perf(?:ormance)?|laggy|memory|leak\\w*|latency|expensive|faster|optimi[sz]e|\\d+ ?(?:min|mins|minutes|sec|secs|seconds|s|gb)\\b.{0,20}(?:too|under|down|long|much)|too (?:slow|long|much|many|big|expensive|complex|messy)",
  "securi\\w+|unsafe|attack\\w*|hack\\w*|abuse|exploit|vuln\\w*|break(?:s|ing)? in(?:to)?|worst|threat\\w*|risk\\w*|audit",
  "outage|incident|downtime|went down|last nigh?t|last nite|what happened|postmortem",
  "backfill|upgrade|outdated|deprecated|rewrite|port (?:it|this|the|our|to)|(?:move|get|bring|bump|update|migrate) (?:us|it|this|the \\w+|our \\w+|\\w+) (?:from .{1,20} )?to (?:v?\\d+|latest|\\w+ v?\\d+)|(?:bump|upgrade|update) \\w+ (?:to )?v?\\d+$|no downtime|rows",
  "design|architect\\w*|refactor|restructure|messy|spaghetti|decouple|boundar\\w+|naming|glossary|define|everyone (?:mix\\w*|calls?|says?|confus\\w*)",
  "ideas?|decide between|spec|requirements|think(?:ing)? (?:of|about|thr\\w*)|should we|trade ?-?offs?|pros and cons|poke|holes|what if|what am i missing|worth (?:it|building|doing)",
  "skills?|(?:sub)?agents?|claude|prompts?|hooks|evals|grader?|judge|scor(?:e|es|ing)|transcripts?",
  "research|investigate|look into|find out|figure out|official docs?|compare|benchmark (?:it|this|the)|measure|prove|evidence|complain\\w*|ppl want|people want",
  "understand|how (?:this|the|it) .{0,30}works?|how requests? flow|overview|onboard(?:ing)? (?:me|him|her|them|doc)|walk (?:me|him|her|them)|whole (?:thing|codebase|repo|project)|who (?:else )?(?:uses|calls|depends)|still (?:calling|using|needed|useful)",
  "customers?|announce\\w*|what\\W?s new|whats new|release notes?",
  "every (?:day|week|month|night|time|friday|monday|sunday|sprint)|weekly|nightly|automat\\w+|recurring|by itself|each (?:day|week|month|time)|(?:second|third|2nd|3rd|\\d+th) time",
  "prototype|mock ?up|rough|throw ?away|(?:\\d|few|several|different) (?:versions|takes|attempts|ways|approaches)|tdd|tests? first|flak\\w+|left off|half done|where (?:was|were|are) (?:i|we)",
].join('|'))

/** Whether to show the index: true unless a message reads as an answer, a small edit, a command or a quick question. */
export function isWork(prompt) {
  const text = gist(prompt).trim()
  const n = (text.match(/\S+/g) ?? []).length
  if (n < 3) return false
  if (WORK.test(text)) return true
  if (REPLY.test(text)) return n >= 18
  if (n >= 18) return true
  return !SMALL.test(text) && !ASK.test(text) && !LOOKS.test(text) && !PLAIN.test(text)
}
