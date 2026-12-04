/**
 * Built-in document templates (HTML parsed with the shared schema on creation).
 * Keep to nodes/marks declared in @inkwell/schema; unknown markup is dropped.
 */
import type { TemplateId } from '@inkwell/shared';

export interface Template {
  id: TemplateId;
  title: string;
  html: string;
}

const today = () =>
  new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

export function getTemplate(id: TemplateId): Template {
  switch (id) {
    case 'blank':
      return { id, title: 'Untitled document', html: '<p></p>' };

    case 'resume':
      return {
        id,
        title: 'Resume',
        html: `
<h1>Your Name</h1>
<p>City, State · (555) 123-4567 · <a href="mailto:you@example.com">you@example.com</a> · <a href="https://linkedin.com/in/you">linkedin.com/in/you</a></p>
<hr>
<h2>Summary</h2>
<p>Results-driven professional with <strong>5+ years</strong> of experience delivering high-impact projects. Skilled at turning ambiguous problems into clear plans and shipping on time.</p>
<h2>Experience</h2>
<h3>Senior Product Designer — Company Name</h3>
<p><em>Jan 2022 – Present · Remote</em></p>
<ul>
  <li><p>Led the redesign of the core product, increasing activation by 24%.</p></li>
  <li><p>Built and maintained a design system used by 40+ engineers.</p></li>
  <li><p>Mentored three junior designers through structured weekly critiques.</p></li>
</ul>
<h3>Product Designer — Previous Company</h3>
<p><em>Jun 2019 – Dec 2021 · New York, NY</em></p>
<ul>
  <li><p>Shipped the mobile onboarding flow used by over 1M users.</p></li>
  <li><p>Partnered with research to run 30+ usability studies.</p></li>
</ul>
<h2>Education</h2>
<h3>B.A. in Design — University Name</h3>
<p><em>2015 – 2019</em></p>
<h2>Skills</h2>
<p>Product strategy · Interaction design · Prototyping · User research · Accessibility · HTML/CSS</p>`,
      };

    case 'letter':
      return {
        id,
        title: 'Letter',
        html: `
<p><strong>Your Name</strong><br>123 Main Street<br>City, State 00000<br>you@example.com</p>
<p>${today()}</p>
<p>Recipient Name<br>Title<br>Company<br>456 Market Street<br>City, State 00000</p>
<p>Dear Recipient Name,</p>
<p>I am writing to share an update on our recent work together. Over the past few months we have made significant progress, and I wanted to take a moment to outline the key outcomes and what comes next.</p>
<p>First, thank you for your continued support. Your feedback has shaped every decision we have made, and the results speak for themselves.</p>
<p>Looking ahead, I would welcome the chance to discuss how we can build on this momentum. Please let me know a time that works for you.</p>
<p>Sincerely,</p>
<p>Your Name</p>`,
      };

    case 'meeting-notes':
      return {
        id,
        title: 'Meeting notes',
        html: `
<h1>Meeting notes</h1>
<p><strong>Date:</strong> ${today()}<br><strong>Attendees:</strong> Name, Name, Name<br><strong>Facilitator:</strong> Name</p>
<h2>Agenda</h2>
<ol>
  <li><p>Review of last week's action items</p></li>
  <li><p>Project updates</p></li>
  <li><p>Open discussion</p></li>
</ol>
<h2>Notes</h2>
<ul>
  <li><p>Key point discussed</p></li>
  <li><p>Decision made and its rationale</p></li>
</ul>
<h2>Action items</h2>
<ul data-type="taskList">
  <li data-type="taskItem" data-checked="false"><p>Owner — task description — due date</p></li>
  <li data-type="taskItem" data-checked="false"><p>Owner — task description — due date</p></li>
</ul>
<h2>Next meeting</h2>
<p>Date and time · Topics to carry over</p>`,
      };

    case 'project-proposal':
      return {
        id,
        title: 'Project proposal',
        html: `
<h1>Project Proposal</h1>
<p><em>Prepared by Your Name · ${today()}</em></p>
<h2>Overview</h2>
<p>A one-paragraph summary of the project: the problem it solves, who it is for and why now is the right time.</p>
<h2>Goals</h2>
<ul>
  <li><p><strong>Goal 1:</strong> a measurable outcome</p></li>
  <li><p><strong>Goal 2:</strong> a measurable outcome</p></li>
</ul>
<h2>Non-goals</h2>
<ul>
  <li><p>What is explicitly out of scope</p></li>
</ul>
<h2>Proposed approach</h2>
<p>Describe the solution, key design decisions and alternatives considered.</p>
<h2>Timeline</h2>
<table>
  <tbody>
    <tr><th><p>Milestone</p></th><th><p>Description</p></th><th><p>Target date</p></th></tr>
    <tr><td><p>Discovery</p></td><td><p>Research and requirements</p></td><td><p>Week 2</p></td></tr>
    <tr><td><p>Build</p></td><td><p>Implementation and testing</p></td><td><p>Week 6</p></td></tr>
    <tr><td><p>Launch</p></td><td><p>Rollout and measurement</p></td><td><p>Week 8</p></td></tr>
  </tbody>
</table>
<h2>Budget &amp; resources</h2>
<p>Team, tools and estimated costs.</p>
<h2>Risks</h2>
<blockquote><p>List the main risks and how they will be mitigated.</p></blockquote>`,
      };
  }
}
