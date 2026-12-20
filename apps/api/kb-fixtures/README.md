# kb-fixtures

**Everything here is fictional.** "Pat Example" does not exist, and none of these facts are about the site owner. This folder is a stand-in knowledge base used to build and measure retrieval (`npm run kb:eval`) and to run the offline retrieval test, so the pipeline can be tuned without inventing facts about a real person.

- Every entry has `source: fixture`, and `npm run kb:ingest` refuses to write fixture entries into `src/`.
- The real knowledge base is in `../kb/`.
- Eval questions for this corpus: `../kb-eval/fixtures.questions.json`.
