---
title: Mundo 3D de portfólio
org: Projeto pessoal
company: Personal
category: personal
year: 2026
period: 2026
order: 5
featured: false
caseStudy: true
role: Autor
status: Open source
stack: Three.js · WebGPU · GLSL
tech: [Three.js, WebGPU, TypeScript, GLSL]
summary: Um mundo 3D interativo com personagem próprio, máquina de estados de animação e pipeline de renderização refatorado com princípios SOLID.
links:
  repo: https://github.com/natanmacielc/portfolio-2026
metrics:
  - { value: "WebGPU", label: "renderizador" }
  - { value: "FSM", label: "máquina de estados de animação" }
  - { value: "SOLID", label: "desenho do pipeline de renderização" }
---

## O problema

Construir um mundo 3D explorável no navegador sem que o código vire um único loop de renderização gigante.

## O sistema

1. Um personagem próprio conduzido por uma máquina de estados de animação (parado, andando, correndo, interagindo).
2. Um pipeline de renderização em Three.js sobre WebGPU com GLSL próprio, refatorado com princípios SOLID para que passes e sistemas possam ser trocados de forma independente.

## Resultado

Um mundo interativo que roda no navegador, e a experiência com shaders reaproveitada no hero e nos fundos deste site.
