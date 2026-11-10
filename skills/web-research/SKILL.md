---
name: web-research
description: Researching something on the web across several pages or sites - finding, checking and comparing sources. How to fetch, parse and judge pages without looping.
---

# web-research

Each rule below fixes a failure seen in real sessions.

## Fetch
- Use `web_search`, then `fetch_content` before raw curl. They handle redirects, readable text and long pages
  (saved to a file you can rg).
- One fact from a page: `fetch_content({url, mode: "answer", prompt: "<question>"})`. Without `mode` the prompt
  is ignored and you get the page text. On a long page the answer reads on by itself and names the saved file.
- An answer from search results, not a list: `web_search({queries, workflow: "auto-summary"})`.
- Raw curl only when needed, and always with the status: `mkdir -p .agent/tmp && curl -sSL -o .agent/tmp/page.html -w '%{http_code}\n' URL`.
  Not 2xx = no content: don't parse it. An HTTP error page note from the harness means the same.
- Never guess URLs from a pattern; take them from a search result or a page you fetched.
- Wikipedia and other MediaWiki sites (Fandom): page extraction drops their tables, and Fandom blocks page
  fetches. For tables or a blocked page, fetch the wikitext from the wiki's API: Wikipedia
  `https://en.wikipedia.org/w/api.php?action=parse&page=<Title>&prop=wikitext&format=json`, Fandom
  `https://<wiki>.fandom.com/api.php?...` with the same parameters.
- How a page looks (layout, a chart, text drawn as images): `python3 -I <this skill's dir>/screenshot.py URL
  .agent/tmp/page.png`, then `read` the PNG.

## Parse
- Save the page once, then parse it once with a real parser (`python3 -I` with html.parser or json), not a new
  grep pattern per page. Write the parser for the page type and reuse it on the next page of that type.
- Keep the page's order: it is the site's ranking. `sort` / `sort -u | head` gives alphabetical order, not the
  top results.
- Check what you got before using it: count the items and look at the first and last one.

## Judge
- Two signals are independent only if they come from different origins. The same image, text or ID on two sites
  that copy each other is one signal.
- Before the answer, write notes to `.agent/tmp/notes-<topic>.md`: one line per fact with its source
  (`SC = 48 episodes - en.wikipedia.org/wiki/... (episode table)`), then one line on whether the sources agree.
  Write the answer from the notes only; what is not in the notes is not in the answer.
- A count, date or name in your answer carries its source (URL or page title). Two independent sources agree:
  say so. Only one: write "(single source)" next to it. From memory: "(from memory, unverified)". A news
  headline or a search snippet is not a source for a number: open the page.
- Say how sure you are and why; "not found" is a valid answer.

## When it isn't working
- After 2 sites fail the same way, stop and change the approach (another source, another query, the search
  tool instead of curl), or report what you tried. Repeating the method on a third site is a loop.
- A block page (403, 429, captcha, "Just a moment") means stop on that site: don't try to get around it.
- A failed `fetch_content` (403, 404, empty page) is the answer for that URL: don't fetch it again with curl or
  wget. Take the next search result.
