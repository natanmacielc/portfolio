---
title: International credit card payments microservices
org: IBM
company: IBM
category: client
year: 2022
period: Jun 2022 — Sep 2023
order: 3
featured: false
caseStudy: true
role: Software Engineer
status: Delivered
stack: Java · Quarkus · GraphQL
tech: [Java, Spring Boot, Quarkus, PostgreSQL, GraphQL, RabbitMQ, AWS]
summary: Cloud-native microservices for an international credit card payment system, with GraphQL APIs over PostgreSQL and RabbitMQ-decoupled payment flows.
metrics:
  - { value: "GraphQL", label: "precise reads, less over-fetching" }
  - { value: "async", label: "RabbitMQ-decoupled payment flows" }
  - { value: "HA", label: "high-availability financial operations" }
---

## The problem

An international card payment system needed services that internal consumers could query efficiently, and payment flows that survived downstream slowness without failing the whole transaction.

## The system

1. Cloud-native microservices in Java with Spring Boot and Quarkus on AWS, built for secure transaction processing.
2. GraphQL APIs over PostgreSQL so each internal consumer fetches exactly the data it needs across service boundaries.
3. Asynchronous messaging with RabbitMQ to decouple payment steps and absorb failures.

## Outcome

Less over-fetching between services and more resilient, reliable transaction processing for high-availability financial operations.
