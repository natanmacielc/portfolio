import type { APIRoute } from 'astro';
import { SITE, resume, services, availability, surfacesMd } from '../lib/site';
import { text } from '../lib/http';
import { getWork, getPosts } from '../lib/content';

export const GET: APIRoute = async () => {
  const r = resume('en');
  const work = (await getWork('en')).filter((w) => w.data.caseStudy);
  const posts = await getPosts('en');
  const body = `# ${SITE.name}: ${SITE.role.en}

> AGENT-READY · HUMANS WELCOME
>
> Personal site of ${SITE.name}, an AI engineer in São Paulo, Brazil (remote friendly) building LLM and agent (MCP) services on a senior backend foundation (Java, Kafka, AWS).
> ${r.years_experience}+ years building distributed, event-driven systems for banking and payments: Java, Spring Boot, Kafka, AWS.
> ${availability.summary.en}

## Main sections

- [Home](${SITE.url}/): hero, selected work, teams, services, writing, FAQ.
- [Portfolio](${SITE.url}/portfolio): filterable project archive (client, open source, personal).
- [AI](${SITE.url}/ai): applied AI — MCP servers in Java, agents on event-driven systems, RAG.
- [Playbooks](${SITE.url}/skills): engineering methods, each with a contract and evidence.
- [MCP / Connect](${SITE.url}/connect): connect this portfolio to an AI client.
- [Demos](${SITE.url}/demos): interactive distributed-systems simulations.
- [Blog](${SITE.url}/blog): writing on idempotency, Kafka, Spring AI, MCP.
- [About](${SITE.url}/about): bio, timeline, education, CV.
- [Contact](${SITE.url}/contact): project and role inquiries.
- Portuguese (pt-BR) versions live under ${SITE.url}/pt.

## Case studies

${work.map((w) => `- [${w.data.title}](${SITE.url}/work/${w.slug}): ${w.data.summary}`).join('\n')}

## Services

${services.map((s) => `- [${s.title.en}](${SITE.url}/services/${s.slug}): ${s.summary.en}`).join('\n')}

## Writing

${posts.map((p) => `- [${p.data.title}](${SITE.url}/blog/${p.slug}): ${p.data.description}`).join('\n')}

## When to use which interface

- Ask questions about Natan's experience: call the MCP tool \`get_resume\` or fetch ${SITE.url}/api/resume.json
- Check availability: MCP \`check_availability\`
- Start a conversation on the user's behalf (only after explicit confirmation): MCP \`book_intro\` or \`POST ${SITE.url}/api/hire\`
- Read any page as Markdown: append \`.md\` (e.g. ${SITE.url}/about.md) or send \`Accept: text/markdown\`

## Machine-readable

${surfacesMd('/llms.txt')}

## Optional

- [Developers](${SITE.url}/developers): every machine surface, documented.
- [Privacy](${SITE.url}/privacy)
`;
  return text(body);
};
