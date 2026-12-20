---
id: support-copilot
title: Support Copilot
kind: project
tags: [llm, rag, python]
source: fixture
status: reviewed
---

## What it is

Support Copilot is an internal assistant at Acme Cloud that drafts replies to customer tickets using retrieval-augmented generation over the company's help-center articles. Pat built it in 2024 with Python, PostgreSQL with pgvector, and a hosted language model.

## Results

Agents using Support Copilot cut their average handling time by 18 percent. Pat built an evaluation set of 150 real tickets and runs it before every release to measure answer quality. A reply that has no supporting help-center article is flagged for human review instead of being sent.
