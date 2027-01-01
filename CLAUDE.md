# CLAUDE.md — Rules for this repo

## Multiple Sessions

**Several Claude sessions work on this repo at the same time. Check the code before you ask, answer or give instructions.**

- Run `git fetch` and look at `origin/main`, not only your own branch, which may be out of date.
- Check recent merged and open pull requests to see whether another session already did the work.
- Don't ask the user for something (an ID, a setting, a decision) until you've checked whether it's already in the code.
- Don't rely on what you saw or changed earlier in your session. Look again.


## Recommendations and decisions come from the code, never from memory

**Every recommendation, decision or claim about any repo must rest on code or state read in the current session. Memory, a summary of an earlier turn, or a guess from a file name is not evidence.** (Cheryl, 2026-12-30: several answers in one session were wrong because they came from memory or a compacted summary instead of the code.)

- **Read first, then answer.** Before recommending a change or stating how something works, open the file or run the command that shows it. Name the file and line, or show the command output, in the answer.
- **Confirm the context, not just the line.** Read what surrounds it: the scope of a rule, who calls the function, what the heading says. A line taken out of its section is how "the list is out of date" turned out to be wrong (the list covered only Mona routes).
- **Recheck anything that can change.** What is merged, what is open, which branch is checked out, what a file contains now: `git fetch` and look again before saying it. Do not repeat a claim from earlier in the conversation or from a summary without rechecking it.
- **Counts and sizes are measured.** Count with a command; do not carry a number over from a summary (a mockup was called 22 topics when it had 19).
- **Estimates are labeled as estimates** and show what was measured to reach them. Do not state a result (a line count, a saving, a speed-up) before it is measured.
- **Say what was not verified.** If the check needs something the session lacks (live data, a deployed page, a model key, Vercel settings), say "not verified" instead of implying it was checked.
- **If it can't be backed by code, don't recommend it.** Say what would need to be read first, and go read it.
