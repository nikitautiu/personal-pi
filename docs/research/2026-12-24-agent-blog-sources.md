# Sensible blogs and sources on coding agents, harnesses, and evals

**Date:** 2026-12-24
**Question:** find expert, non-hype sources like plicara.ai and jonathannen.com — people who build, measure, and
publish what didn't work, rather than inventing harnesses and cargo-culting techniques.
**Method:** searched broadly, opened candidate pages live, and kept sources with first-hand experience, original
data, negative results, or explicit limits. Self-published field reports that promote their own tool are listed
separately with that caveat. Raw notes: `.agent/tmp/notes-blog-sources.md` (local).

## Closest matches — follow these

### Armin Ronacher — lucumr.pocoo.org
Builder (Pi/Earendil); systems framing, willing to publish failures.
- [Agentic Coding Things That Didn't Work](https://lucumr.pocoo.org/2025/7/30/things-that-didnt-work/) (2025-07-30) — slash commands, hooks, print mode, sub-agents mostly didn't stick; "very little of what I attempted I ended up sticking with"; rule: delete automations you stop using.
- [The Coming Loop](https://lucumr.pocoo.org/2026/6/23/the-coming-loop/) (2026-06-23) — outer harness loops work for mechanical/verifiable work, not durable code; warns about "software as organism" and abdicating judgment.
- [Agent Design Is Still Hard](https://lucumr.pocoo.org/2025/11/21/agents-are-hard/) (2025-11-21)
- [Agentic Coding Recommendations](https://lucumr.pocoo.org/2025/6/12/agentic-coding/) (2025-06-12)

### Dan Luu — danluu.com
The strongest empirical writer here; controlled-ish tests with costs, reruns, and stated uncertainty.
- [How well do agents use test/verification techniques?](https://danluu.com/agentic-testing/) (2026-09-07) — 26 prompt conditions × 80 runs: TDD, QuickCheck, Lean 4, formal-methods prompts mostly **did not beat "Default"**; agents are bad at testing by default; Codex-recommended testing skills underperformed.
- [Test/verification technique effectiveness with Astra](https://danluu.com/astra-testing/) (2026-11-02) — rerun with GPT-6 Astra: Zstd saturated; many techniques beat Default but error bars are wide; TDD still underperformed; Proptest/ACL2 did well; warns against over-claiming.
- [Agentic test processes, LLM benchmarks…](https://danluu.com/ai-coding/) (updated late 2026) — testing not review is the bottleneck; public benchmarks "basically meaningless" / "superstitious beliefs"; run-to-run variance often exceeds the effect being measured.

### Hamel Husain (with Shreya Shankar) — hamel.dev
Evals practitioner/consultant; anti-off-the-shelf metrics and anti-framework.
- [Lies, Damned Lies, and AI Benchmarks](https://hamel.dev/blog/posts/benchmarks/) (2026-12-17) — trace-level audit of benchmark bugs (DeepSWE, OSWorld, RTEB, etc.).
- [A Field Guide to Rapidly Improving AI Products](https://hamel.dev/blog/posts/field-guide/) (2025-03-24)
- [Your AI Product Needs Evals](https://hamel.dev/blog/posts/evals/) (2024-03-29)
- [Evals Skills for Coding Agents](https://hamel.dev/blog/posts/evals-skills/) (2026-03-02)

### Eugene Yan — eugeneyan.com
Applied ML, evals, practical methodology.
- [Lessons from 12 Evals: Where They Break and What to Measure Instead](https://eugeneyan.com/writing/public-evals/) (2026-11-22) — 8 of 12 public evals showed graders failing correct work; grader bugs dominate; scores are a model–harness pair.
- [How to Work and Compound with AI](https://eugeneyan.com/writing/working-with-ai) (2026-05-03)
- [Product Evals in Three Simple Steps](https://eugeneyan.com/writing/product-evals) (2025-11-23)

### David Crawshaw — crawshaw.io
Ex-Google/Tailscale engineer; first-hand and blunt.
- [Eight more months of agents](https://crawshaw.io/blog/eight-more-months-of-agents) (2026-02-08) — "harnesses have not improved much"; "Right now, it is all about the model"; benchmarks "gamed to death"; still reports agents "fail catastrophically several times a week."
- [How I program with Agents](https://crawshaw.io/blog/programming-with-agents) (2025-06-08)
- [The agent principal-agent problem](https://crawshaw.io/blog/agent-principal-agent) (2026-05-07)

### antirez (Salvatore Sanfilippo) — antirez.com
Redis creator; hands-on tool design and QA. Dates are relative on the site (approximate calendar dates).
- [A new era for software testing](https://antirez.com/news/168) (≈2026-06-07) — agent as QA engineer with a markdown checklist; automatic QA can raise the quality bar.
- [Alternatives for the EDIT tool of LLM agents](https://antirez.com/news/166) (≈2026-05-19)
- [Automatic programming](https://antirez.com/news/159) (≈2026-01-31)
- [Coding with LLMs in the summer of 2025 (an update)](https://antirez.com/news/154) (≈2025-07-20)

### Sean Goedecke — seangoedecke.com
Working engineer, high cadence, grounded.
- [What have we learned about building agentic AI tools?](https://www.seangoedecke.com/ideas-in-agentic-ai-tooling/) (2025-10-19) — "building an agentic coding tool is normal software engineering"; "I think sub-agents are mostly fluff, but I could be wrong."
- [Programming (with AI agents) as theory building](https://www.seangoedecke.com/programming-with-ai-agents-as-theory-building/) (2026-04-03)
- [Software factories should have a low output volume](https://www.seangoedecke.com/software-factories-should-have-a-low-output-volume/) (2026-12-11)

### Simon Willison — simonwillison.net
Very high volume (111 posts tagged `agents`), hands-on experiments and skeptical annotation.
- [smevals: small eval suite for models, prompts, harnesses](https://simonwillison.net/2026/Jul/31/smevals/) (2026-07-31)
- [Helping people write code again](https://simonwillison.net/2026/Jan/4/coding-again/) (2026-01-04)
- Tag page: [simonwillison.net/tags/agents](https://simonwillison.net/tags/agents/). Caveat: lots of link-blog/quotes; filter by tag.

### Thorsten Ball — ampcode.com/notes + thorstenball.com
Amp co-creator; demystifies harnesses.
- [How to Build an Agent](https://ampcode.com/notes/how-to-build-an-agent) (2025-04-15) — "It's an LLM, a loop, and enough tokens"; ~300–400 lines, three tools; "elbow grease."
- [Agents for the Agent](https://ampcode.com/notes/agents-for-the-agent) (2025-06-10)
- [What I believe about the future of software development](http://thorstenball.com/blog/2026/09/19/what-i-believe-about-the-future-of-software-development/) (2026-09-19, bullish opinion piece)

### Addy Osmani — addyosmani.com
Guarded, practical loop engineering.
- [Practical Loop Engineering](https://addyosmani.com/blog/practical-loop-engineering/) (2026-08-14) — maker/checker separation, verification skills, stop rules; "you are not delegating the taste and the judgment."

## Measurement and skeptical sources

- **METR** — [metr.org/blog](https://metr.org/blog/):
  - [Measuring AI Ability to Complete Long Tasks](https://metr.org/blog/2025-03-19-measuring-ai-ability-to-complete-long-tasks/) (2025-03-19)
  - RCT: [Measuring the Impact of Early-2025 AI on Experienced Open-Source Developer Productivity](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/) (2025-07-10) — 16 devs, 246 issues; AI-allowed took **19% longer** while devs believed +20%.
  - [Open-Source Agent Evaluation Platform (Hawk)](https://metr.org/blog/2026-12-17-hawk/) (2026-12-17) — records calls directly because "agents are increasingly able to cheat on evaluations."
- **AI Snake Oil / Normal Tech** (Sayash Kapoor & Arvind Narayanan, Princeton):
  - [AI Agents That Matter](https://arxiv.org/abs/2407.01502) (2024-07-01) — cost+accuracy, conflated benchmarks, holdout, reproducibility.
  - [Why AI hasn't replaced software engineers, and won't](https://www.normaltech.ai/p/why-ai-hasnt-replaced-software-engineers) (≈2026-06-11)
  - [New paper: Emerging trends in AI agent evaluation](https://www.normaltech.ai/p/new-paper-emerging-trends-in-ai-agent) (2026-10-19)
- **Daniel Guo — [A Harness Is a Hypothesis About What the Model Cannot Do Yet](https://daniel-guooo.github.io/blog/a-harness-is-a-hypothesis-about-what-the-model-cannot-do-yet/)** (2026-03-27) — every harness component is an assumption about model limits; "A planner is not valuable because 'good agent systems have planners'"; harnesses should be removable/testable/replaceable.
- **Martin Fowler site (Birgitta Böckeler) — [Harness engineering for coding agent users](https://martinfowler.com/articles/harness-engineering.html)** (2026-04-02) — guides (feedforward) vs sensors (feedback), computational vs inferential; limits: sensors don't catch misdiagnosis/overengineering/misunderstood instructions.
- **HarnessTax (Melissa Pan et al.) — [arXiv:2612.05657](https://arxiv.org/abs/2612.05657)** (2026-12-03) — 8 models × 3 harnesses (Claude Code, Codex, **Pi**) × 4 benchmarks: harness choice barely changes success rate but changes cost up to 3×; Claude Code cost **2.1× Pi** on Terminal-Bench 4.0 with no detectable success gap; **Pi with four tools is on the cost–success Pareto frontier on every benchmark**; subagents in Codex **+3.0× cost** on Terminal-Bench 2.0 with no success gain.
- **Kent Beck — [Augmented Coding: Beyond the Vibes](https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes)** (2025-06-25) — B+Tree in Rust/Python with TDD; correctness/performance good, code quality not (accidental complexity); watch for loops, unrequested functionality, test-cheating.
- **Answer.AI — [Thoughts On A Month With Devin](https://www.answer.ai/posts/2025-01-08-devin.html)** (Jan 2025) — 20 tasks: 14 failures, 3 successes, 3 inconclusive; no pattern predicting success.
- **Lilian Weng — [Harness Engineering for Self-Improvement](https://lilianweng.github.io/posts/2026-07-04-harness/)** (2026-07-04) — rigorous literature survey, not first-hand; warns of harness overengineering; "intelligence is still the core"; "Humans should move up the stack, not be removed from the loop."
- **Karpathy — [Verifiability](https://karpathy.bearblog.dev/verifiability/)** (2025-11-17) — conceptual anchor for why verifiable tasks improve faster.
- **Cognition — [Don't Build Multi-Agents](https://cognition.ai/blog/dont-build-multi-agents)** (2025-06-12) and **Anthropic — [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)** (2024-12-19) — vendor primary sources, but explicitly anti-framework and useful as baselines.

## Individual field reports with numbers (read with caveats)

Self-published, often promoting the author's own tool/harness — good evidence, not neutral authorities.

- [Jackson Ly — What broke running 20 coding agents](https://jacksonly.xyz/blog/what-broke-running-20-coding-agents) (2026-11-12, updated 11-30) — 10–20 parallel agents, ~229B tokens/month; 4.5-day/40.8M-token zero-commit run; 28/308 tests reported green; rule file grew 434→1,554 lines in a day and stopped being followed.
- [Jason MacLulich — Context engineering in practice](https://maclulich.com/blog/context-engineering-in-practice/) (undated, refs 2026-10-24) — own harness logs: turns >150 calls cost $108 vs $8.47 for the rest; cap calls/turn outside the model; trim startup prompt 47K→10K tokens.
- [Yohei Nakamura — Night loop audit](https://yoheinakamura.dev/night-loop-audit/) (2026-08-17) — 22 days: 72 tickets → 56 PRs, 54 merged.
- [Cristiano Mazzella — How I run a coding agent overnight](https://missingpackage.dev/writing/how-i-run-a-coding-agent-overnight/) (2026-08-16) — separate verifier with command evidence; stops matter more than starts.
- [Nir Adler — Harbor eval](https://blog.niradler.com/porc-pi-orc-evaluated-with-harbor) (2026-12-02) — 12-task × 24-trial suite 6/24 → 24/24 vs plain Pi 2/24.
- [Saurabh Patel — An agent harness that lost to a single API call](https://savabs.github.io/2026/08/31/agent-harness-lost-to-one-api-call.html) (2026-08-31) — pre-registered N=1: harness 0 tests unblocked, 249s/$0.53 vs one API call 287 tests unblocked, 4.5s/$0.05; killed the project same day.
- [Shuo Qiu — Why we can't measure it](https://www.shuoq.dev/posts/coding-agent-evaluation-why-we-cant-measure-it) (2026-07-12) — critical synthesis of benchmark audits, no original data.

## Read critically / skip

- **Geoffrey Huntley** ([loops of agony](https://ghuntley.com/agony/) 2026-12-14; Ralph loop) — first-hand, but aphoristic/hyperbolic and the origin of a lot of cargo-culted loop patterns.
- **Vendor engineering blogs** (Anthropic, Cognition, Amp news) — useful primary sources, marketing-adjacent.
- **Gergely Orosz / Pragmatic Engineer** — good reporting and interviews (e.g. [What's a "software factory" anyway?](https://newsletter.pragmaticengineer.com/p/what-is-a-software-factory), 2026-12-08), but second-hand.
- **Ed Zitron — Cargo Culture** — polemic, not measurement; skip for rigor.
- General "top AI tools" listicles, "awesome" repos, and framework launch posts.
