---
title: Migração da plataforma de débito automático
org: Itaú Unibanco
company: Itaú
category: client
year: 2025
period: Ago 2025 — Atual
order: 1
featured: true
caseStudy: true
role: Engenheiro de Software Sênior
status: Em produção, 24/7
stack: Java 25 · Kafka · AWS
tech: [Java, Kafka, AWS, DynamoDB, Kinesis, Athena, Kubernetes, Terraform, Datadog]
summary: Migração de uma plataforma central de débito automático do mainframe/COBOL para uma arquitetura orientada a eventos na AWS, escalando de um piloto de 2M de transações para mais de 200M de débitos mensais.
metrics:
  - { value: "200M+", label: "débitos automáticos por mês" }
  - { value: "100x", label: "crescimento de volume desde o piloto" }
  - { value: "24/7", label: "operação contínua" }
  - { value: "0", label: "tolerância a liquidação em duplicidade" }
---

## O problema

Os débitos automáticos do maior banco privado do Brasil rodavam em um ecossistema batch de mainframe/COBOL. A plataforma precisava escalar, publicar mais rápido e operar continuamente — sem jamais cobrar um cliente duas vezes ou perder uma liquidação quando algo falhasse no meio do caminho.

## O sistema

1. Quebra do fluxo batch em uma arquitetura distribuída orientada a eventos na AWS: Kafka e SQS/SNS para transporte, DynamoDB para estado, Kinesis e Athena para análise de eventos.
2. Todos os consumidores idempotentes, com backpressure e retries limitados, para que falhas parciais e replays de eventos liquidem corretamente.
3. Estratégia de particionamento do Kafka e multithreading do Java 25 para paralelizar a liquidação mantendo a ordem por conta.
4. SLIs e SLOs para os serviços de alta disponibilidade, com tracing distribuído e alertas no Datadog; Athena para diagnosticar divergências de liquidação em fluxos assíncronos.

## Resultado

A plataforma saiu de um piloto de 2M de transações para mais de 200M de débitos automáticos mensais — um aumento de 100x — em operação contínua 24/7, atendendo milhões de clientes.
