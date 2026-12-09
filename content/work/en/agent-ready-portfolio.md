---
title: Agent-ready portfolio
org: Personal project
company: Personal
category: open-source
year: 2026
period: 2026
order: 6
featured: false
caseStudy: true
role: Design & fullstack
status: Live at natancavalcanti.dev
stack: Spring AI · Astro · WebGL
tech: [Java, Spring Boot, Spring AI, MCP, AWS Lambda, CloudFront, Astro, Svelte, WebGL, GSAP]
summary: This site. A static Astro front end with WebGL motion, plus a Java 25 / Spring AI service exposing an MCP server and an idempotent hire API, running serverless on AWS at zero cost.
links:
  repo: https://github.com/natanmacielc/natanmacielc
  site: https://natancavalcanti.dev
metrics:
  - { value: "4", label: "MCP tools" }
  - { value: "EN / PT", label: "languages" }
  - { value: "10+", label: "machine-readable surfaces" }
---

## The problem

Recruiters and teams increasingly send an AI agent to evaluate a candidate before a human reads anything. A portfolio should be readable by both.

## The system

1. A Spring AI MCP server over Streamable HTTP with get_resume, get_services, check_availability, and book_intro, with a manifest ready for the official MCP Registry.
2. A REST API with OpenAPI 3.1, an idempotent hire endpoint (the Idempotency-Key is handed to the email provider, so no database is needed), rate limiting with IETF RateLimit headers, and RFC 9457 errors.
3. Agent discovery: llms.txt, AGENTS.md, an RFC 9727 API catalog, Markdown twins for every content page, and WebMCP tools registered in the browser.
4. An Astro + Svelte front end with Lenis, GSAP, and hand-written WebGL2 shaders, all respecting reduced motion.
5. Serverless and stateless on AWS for $0 a month: S3 + CloudFront (flat-rate Free plan, with WAF and Route 53 included) for the site, CloudFront Functions for content negotiation, and the Spring service on Lambda with SnapStart, all defined in AWS CDK.

## Outcome

Any MCP client can ask "what has Natan shipped?" and get structured answers, and humans get a fast, animated site — from one shared content source.
