---
title: Automatic debit platform migration
org: Itaú Unibanco
company: Itaú
category: client
year: 2025
period: Aug 2025 — Present
order: 1
featured: true
caseStudy: true
role: Senior Software Engineer
status: In production, 24/7
stack: Java 25 · Kafka · AWS
tech: [Java, Kafka, AWS, DynamoDB, Kinesis, Athena, Kubernetes, Terraform, Datadog]
summary: Migrated a core automatic debit platform from mainframe/COBOL to an event-driven architecture on AWS, scaling from a 2M-transaction pilot to 200M+ monthly debits.
metrics:
  - { value: "200M+", label: "monthly automatic debits" }
  - { value: "100x", label: "volume growth from pilot" }
  - { value: "24/7", label: "continuous operation" }
  - { value: "0", label: "tolerance for double settlement" }
---

## The problem

Automatic debits at Brazil's largest private bank ran on a mainframe/COBOL batch ecosystem. The platform needed to scale, deploy faster, and operate continuously — without ever charging a customer twice or losing a settlement when something failed halfway.

## The system

1. Broke the batch flow into a distributed, event-driven architecture on AWS: Kafka and SQS/SNS for transport, DynamoDB for state, Kinesis and Athena for event analytics.
2. Made every consumer idempotent and added backpressure and bounded retries, so partial failures and event replays settle correctly.
3. Designed the Kafka partition strategy and used Java 25 multithreading to parallelize settlement while keeping per-account ordering.
4. Defined SLIs and SLOs for the high-availability services and instrumented distributed tracing and alerting in Datadog; used Athena to diagnose settlement discrepancies across asynchronous flows.

## Outcome

The platform went from a 2M-transaction pilot to 200M+ monthly automatic debits — a 100x increase — under continuous 24/7 operation, serving millions of customers.
