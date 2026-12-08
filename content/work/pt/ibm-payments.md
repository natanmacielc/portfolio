---
title: Microsserviços de pagamentos internacionais com cartão
org: IBM
company: IBM
category: client
year: 2022
period: Jun 2022 — Set 2023
order: 3
featured: false
caseStudy: true
role: Engenheiro de Software
status: Entregue
stack: Java · Quarkus · GraphQL
tech: [Java, Spring Boot, Quarkus, PostgreSQL, GraphQL, RabbitMQ, AWS]
summary: Microsserviços cloud-native para um sistema internacional de pagamentos com cartão, com APIs GraphQL sobre PostgreSQL e fluxos desacoplados por RabbitMQ.
metrics:
  - { value: "GraphQL", label: "leituras precisas, menos over-fetching" }
  - { value: "async", label: "fluxos de pagamento via RabbitMQ" }
  - { value: "HA", label: "operações financeiras de alta disponibilidade" }
---

## O problema

Um sistema internacional de pagamentos com cartão precisava de serviços que consumidores internos pudessem consultar com eficiência e de fluxos de pagamento que sobrevivessem à lentidão de dependências sem falhar a transação inteira.

## O sistema

1. Microsserviços cloud-native em Java com Spring Boot e Quarkus na AWS, pensados para processamento seguro de transações.
2. APIs GraphQL sobre PostgreSQL para que cada consumidor interno busque exatamente os dados de que precisa.
3. Mensageria assíncrona com RabbitMQ para desacoplar etapas do pagamento e absorver falhas.

## Resultado

Menos over-fetching entre serviços e processamento de transações mais resiliente e confiável para operações financeiras de alta disponibilidade.
