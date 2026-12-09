---
title: Portfólio pronto para agentes
org: Projeto pessoal
company: Personal
category: open-source
year: 2026
period: 2026
order: 6
featured: false
caseStudy: true
role: Design e fullstack
status: No ar em natancavalcanti.dev
stack: Spring AI · Astro · WebGL
tech: [Java, Spring Boot, Spring AI, MCP, AWS Lambda, CloudFront, Astro, Svelte, WebGL, GSAP]
summary: Este site. Um front end estático em Astro com movimento em WebGL, e um serviço Java 25 / Spring AI que expõe um servidor MCP e uma API de contratação idempotente, rodando serverless na AWS a custo zero.
links:
  repo: https://github.com/natanmacielc/natanmacielc
  site: https://natancavalcanti.dev
metrics:
  - { value: "4", label: "tools MCP" }
  - { value: "EN / PT", label: "idiomas" }
  - { value: "10+", label: "superfícies legíveis por máquinas" }
---

## O problema

Recrutadores e times cada vez mais enviam um agente de IA para avaliar um candidato antes que um humano leia qualquer coisa. Um portfólio deveria ser legível pelos dois.

## O sistema

1. Um servidor MCP em Spring AI sobre Streamable HTTP com get_resume, get_services, check_availability e book_intro, com manifesto pronto para o MCP Registry oficial.
2. Uma API REST com OpenAPI 3.1, endpoint de contratação idempotente (a Idempotency-Key é repassada ao provedor de e-mail, então nenhum banco de dados é necessário), rate limiting com cabeçalhos RateLimit da IETF, e erros RFC 9457.
3. Descoberta por agentes: llms.txt, AGENTS.md, catálogo de APIs RFC 9727, versões em Markdown de cada página e tools WebMCP registradas no navegador.
4. Um front end em Astro + Svelte com Lenis, GSAP e shaders WebGL2 escritos à mão, respeitando a preferência por movimento reduzido.
5. Serverless e sem estado na AWS por US$ 0 por mês: S3 + CloudFront (plano Free de preço fixo, com WAF e Route 53 incluídos) para o site, CloudFront Functions para negociação de conteúdo e o serviço Spring no Lambda com SnapStart, tudo definido em AWS CDK.

## Resultado

Qualquer cliente MCP pode perguntar "o que o Natan já entregou?" e receber respostas estruturadas, e humanos ganham um site rápido e animado — a partir de uma única fonte de conteúdo.
