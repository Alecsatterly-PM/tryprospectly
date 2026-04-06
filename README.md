# AI Talent Search

**An LLM-powered prototype that translates plain-English recruiter queries into structured talent search filters.**

---

## The Problem

Recruiters live in boolean search. Every day, they build long strings of AND/OR/NOT logic to find candidates across sourcing platforms — and it's one of the most painful parts of the job.

A typical boolean string for a senior software engineering role might look like this:

```
("software engineer" OR "software developer" OR "SDE") AND ("Java" OR "Python" OR "Go") AND ("distributed systems" OR "microservices") AND ("AWS" OR "GCP" OR "Azure") NOT ("intern" OR "junior" OR "entry level")
```

The problems compound fast:

- **Steep learning curve.** Junior recruiters take months to get comfortable writing effective booleans. Senior recruiters hoard their best strings like trade secrets.
- **Brittle logic.** Miss one synonym, one title variation, one regional spelling — and you silently lose candidates from your results. There's no feedback loop telling you what you missed.
- **Time sink.** Recruiters report spending 30–45 minutes building and refining a single complex search string before they even start reviewing profiles.
- **All-or-nothing precision.** Boolean is binary. There's no concept of "close match" or weighted relevance. A candidate either hits every keyword or they don't show up at all.
- **No semantic understanding.** Boolean treats "built scalable payment systems" and "payments infrastructure engineer" as completely unrelated strings — even though any recruiter would recognize them as the same skillset.

The net effect: recruiters under-search (too narrow, missing qualified candidates) or over-search (too broad, drowning in noise), and the platform gets blamed for "bad results" when the real issue is the query interface itself.

## The Idea

What if a recruiter could just describe what they're looking for in plain English?

> *"I need a senior backend engineer with 5+ years of experience in distributed systems. They should know Java or Go, have cloud experience, and ideally have worked at a high-growth startup. No consultants."*

And an LLM could translate that into a structured, optimized search — handling synonym expansion, title variations, seniority inference, and exclusion logic automatically?

That's what this prototype explores.

## Goal

Build a working proof of concept that demonstrates how LLMs can sit between a recruiter and a search engine to:

1. **Parse natural language** job requirements into structured search intent
2. **Expand synonyms and variations** that a recruiter might miss (title variants, regional terminology, adjacent skills)
3. **Generate optimized search queries** with proper boolean logic, weighting, and exclusions
4. **Explain the search back** to the recruiter in human-readable terms so they can review, adjust, and trust the output

This is not about replacing boolean — it's about making it accessible to every recruiter, not just the ones who've spent years mastering the syntax.

## Status

🚧 **Early prototype** — actively building.

## Built With

- Built with Claude as an AI pair-programmer
- More details on stack and architecture coming as the prototype takes shape

## About

I'm a product leader working in AI and recruiting technology. I built this prototype to explore a question I keep running into: why are we still asking recruiters to write code-like syntax to do their core job? This is a personal learning project, not affiliated with any employer.
