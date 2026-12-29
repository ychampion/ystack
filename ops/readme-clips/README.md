# The README's clips

| Clip | What it shows |
| --- | --- |
| [`install`](../../claude/docs/clips/install.gif) | A Claude Code terminal: `/plugin install ystack-core`, then a setting ticked and applied in `/ystack-setup`. The typing is played by a script and waits are cut short. |
| [`tests`](../../claude/docs/clips/tests.gif) | The result of one `npm test`, as Claude Code passes it to the model, without and with `output-diet`. |
| [`skills`](../../claude/docs/clips/skills.gif) | The skill list in the first call of a session, without and with `prompt-diet`. |

## The numbers

Claude Code 2.1.358 on Ubuntu, a fresh home folder for each side, December 29, 2026. Counted in characters, from the requests Claude Code sent.

| | Without | With | Less |
| --- | --- | --- | --- |
| One `npm test` in [expressjs/body-parser](https://github.com/expressjs/body-parser), 302 tests passing | 16,719 | 8,506 | **49%** |
| The skill list: the skills of [anthropics/skills](https://github.com/anthropics/skills), [obra/superpowers](https://github.com/obra/superpowers) and [mattpocock/skills](https://github.com/mattpocock/skills), and the built-in ones (62 in the list) | 20,687 | 1,309 | **94%** |
| That whole first call: tools, instructions, skill list and message | 64,927 | 46,120 | **29%** |

The model is a small local server ([`stand-in.mjs`](stand-in.mjs)): it asks for `npm test`, answers "ok", and saves each request. The numbers are about what Claude Code sends, so they don't depend on what a model would write.

## Record them again

On Debian or Ubuntu, with `claude`, Node, git, ffmpeg, the packages `fonts-dejavu-core` and `fonts-freefont-ttf` (for signs JetBrains Mono lacks), and Python with `pyte`, `pillow` and `fonttools`:

```bash
ops/readme-clips/record.sh /tmp/recordings
python3 ops/readme-clips/render.py /tmp/recordings JetBrainsMono-Regular.ttf JetBrainsMono-Bold.ttf Inter.ttf /tmp/clips
cp /tmp/clips/*.gif claude/docs/clips/
```

`record.sh` uses port 8977 and a temporary home folder, and leaves your own Claude Code settings alone. The fonts are [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) and [Inter](https://github.com/google/fonts/tree/main/ofl/inter).
