import { runScenario, scenarios } from './scenarios.mjs';

const buttons = document.querySelector('#scenario-buttons');
const output = document.querySelector('#result');
const outcomes = {
  created: 'Reply task created',
  replayed: 'Duplicate recognised',
  review: 'Manager review required',
  blocked: 'Processing blocked',
};

function element(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function card(label, content) {
  const container = element('div', '', 'card');
  container.append(element('span', label, 'label'), element('p', content));
  return container;
}

function showScenario(name) {
  for (const button of buttons.children) {
    button.setAttribute('aria-pressed', String(button.value === name));
  }

  const { status, summary, analysisRuns, tasks } = runScenario(name);
  const badge = element('span', outcomes[status], 'outcome');
  badge.dataset.status = status;
  const counts = element('div', '', 'counts');
  for (const [label, count] of [['simulated AI run', analysisRuns], ['CRM task', tasks.length]]) {
    const item = element('span', '');
    item.append(element('strong', count), count === 1 ? label : `${label}s`);
    counts.append(item);
  }
  output.replaceChildren(badge, element('p', summary), counts);
  if (status !== 'blocked' && status !== 'review') {
    output.append(card('Partner message', scenarios[name].message.text));
  }
  for (const task of tasks) {
    output.append(card(`CRM task · ${task.status}`, task.title));
    if (task.draft) output.append(card('Draft for manager', task.draft));
  }
}

for (const [name, { label, detail }] of Object.entries(scenarios)) {
  const button = element('button', label);
  button.type = 'button';
  button.value = name;
  button.append(element('span', detail));
  button.addEventListener('click', () => showScenario(name));
  buttons.append(button);
}
showScenario('reply');
