'use strict';

function node(tag, options = {}) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === 'text') element.textContent = value;
    else if (key === 'class') element.className = value;
    else element.setAttribute(key, value);
  }
  return element;
}

function setupBuilder(builder) {
  const type = builder.dataset.builder;
  const choices = JSON.parse(builder.dataset.choices || 'null');
  const stored = JSON.parse(builder.dataset.state || '[]');
  const output = builder.querySelector('input[type=hidden]');
  const container = builder.querySelector('[data-items]');
  const addButton = builder.querySelector('[data-add]');
  const records = new Map();
  const empty = node('p', { class: 'empty builder-empty', text: {
    sections: 'Add a section to share more about the event.',
    fields: 'Add a question to collect more information.',
    tickets: 'Add a ticket category so guests can register.'
  }[type] });

  function sync() {
    const cards = [...container.querySelectorAll('.builder-card')];
    output.value = JSON.stringify(cards.map(card => records.get(card)));
    empty.hidden = cards.length > 0;
    addButton.disabled = cards.length >= 20;
    cards.forEach((card, index) => {
      card.querySelector('[data-up]').disabled = index === 0;
      card.querySelector('[data-down]').disabled = index === cards.length - 1;
    });
  }

  function add(item, focus) {
    const card = node('div', { class: 'builder-card' });
    records.set(card, item);
    const top = node('div', { class: 'builder-heading' });
    const heading = node('strong', { text: item.title || item.label || item.name || 'New item' });
    const controls = node('div', { class: 'card-controls' });
    const up = node('button', { type: 'button', class: 'btn icon', 'aria-label': 'Move up', 'data-up': '', text: '↑' });
    const down = node('button', { type: 'button', class: 'btn icon', 'aria-label': 'Move down', 'data-down': '', text: '↓' });
    const remove = node('button', { type: 'button', class: 'btn subtle small', text: 'Remove' });
    up.addEventListener('click', () => {
      container.insertBefore(card, card.previousElementSibling);
      sync();
      (up.disabled ? down : up).focus();
    });
    down.addEventListener('click', () => {
      container.insertBefore(card.nextElementSibling, card);
      sync();
      (down.disabled ? up : down).focus();
    });
    remove.addEventListener('click', () => {
      card.remove();
      records.delete(card);
      sync();
      addButton.focus();
    });
    if (type === 'tickets') {
      up.hidden = true;
      down.hidden = true;
      if (item.sold) {
        remove.disabled = true;
        remove.title = 'Registrations are already linked to this ticket.';
      }
    }
    controls.append(up, down, remove);
    top.append(heading, controls);
    card.append(top);

    function control(caption, key, options = {}) {
      const { select, textarea, readable, ...attrs } = options;
      const input = node(select ? 'select' : textarea ? 'textarea' : 'input', attrs);
      if (select) {
        for (const [key, label] of Object.entries(select)) input.append(node('option', { value: key, text: label }));
      }
      if (input.type === 'checkbox') input.checked = Boolean(item[key]);
      else if (input.type !== 'file') input.value = item[key] ?? '';
      const label = node('label', input.type === 'checkbox' ? { class: 'check' } : {});
      if (input.type === 'checkbox') label.append(input, caption);
      else label.append(caption, input);
      if (input.type !== 'file') input.addEventListener('input', () => {
        item[key] = input.type === 'checkbox' ? input.checked : input.value;
        if (readable) heading.textContent = input.value.trim() || 'New item';
        sync();
      });
      card.append(label);
      return { label, input };
    }

    if (type === 'sections') {
      const sectionType = control('Section type', 'type', { select: Object.fromEntries(choices.map(choice => [choice, choice])) });
      const title = control('Section heading', 'title', { required: '', maxlength: '100', readable: true });
      let previous = item.type;
      sectionType.input.addEventListener('change', () => {
        if (title.input.value === previous) {
          title.input.value = sectionType.input.value;
          title.input.dispatchEvent(new Event('input'));
        }
        previous = sectionType.input.value;
      });
      control('Content', 'content', { textarea: true, maxlength: '4000', rows: '4' });
      if (/^\/media\/[a-f0-9]{36}\.(?:png|jpg|webp)$/.test(item.image || '')) {
        card.append(node('img', { src: item.image, class: 'upload-thumb', alt: 'Current section image' }));
        control('Remove current image', 'removeImage', { type: 'checkbox' });
      }
      control('Section image', 'image', { type: 'file', name: 'image_' + item.id, accept: 'image/png,image/jpeg,image/webp' });
    } else if (type === 'fields') {
      control('Field label', 'label', { required: '', maxlength: '100', readable: true });
      const fieldType = control('Field type', 'type', { select: choices });
      const options = control('Options (one per line)', 'options', { textarea: true, maxlength: '1600', rows: '3' });
      function toggleOptions() {
        const visible = ['select', 'radio', 'checkbox'].includes(fieldType.input.value);
        options.label.hidden = !visible;
        options.input.required = visible;
      }
      fieldType.input.addEventListener('change', toggleOptions);
      toggleOptions();
      control('Required field', 'required', { type: 'checkbox' });
    } else {
      control('Ticket name', 'name', { required: '', maxlength: '80', readable: true });
      control('Quantity', 'quantity', { type: 'number', min: String(Math.max(1, item.sold || 0)), max: '100000', required: '' });
    }
    container.append(card);
    sync();
    if (focus) card.querySelector('input, select').focus();
  }

  container.append(empty);
  stored.forEach(item => add(item, false));
  addButton.addEventListener('click', () => {
    const defaults = {
      sections: { id: crypto.randomUUID(), type: 'About the event', title: 'About the event', content: '' },
      fields: { label: '', type: 'text', required: false, options: '' },
      tickets: { name: '', quantity: 25 }
    };
    add(defaults[type], true);
  });
  sync();
}

document.querySelectorAll('[data-builder]').forEach(setupBuilder);

document.querySelectorAll('[data-required-checks]').forEach(group => {
  const inputs = [...group.querySelectorAll('input')];
  function validate() {
    inputs[0]?.setCustomValidity(inputs.some(input => input.checked) ? '' : 'Select at least one option.');
  }
  group.addEventListener('change', validate);
  validate();
});

document.querySelector('[data-registration-error]')?.focus();

document.querySelectorAll('form[data-busy]').forEach(form => {
  form.addEventListener('submit', event => {
    if (form.hasAttribute('data-confirm') && !window.confirm(form.title)) {
      event.preventDefault();
      return;
    }
    if (event.submitter) {
      event.submitter.disabled = true;
      event.submitter.setAttribute('aria-busy', 'true');
      event.submitter.dataset.original = event.submitter.textContent;
      event.submitter.textContent = 'Working…';
    }
  });
});

window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  for (const button of document.querySelectorAll('button[data-original]')) {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = button.dataset.original;
    delete button.dataset.original;
  }
});

document.querySelectorAll('[data-copy]').forEach(button => {
  button.addEventListener('click', async () => {
    const url = new URL(button.dataset.copy, window.location.href).href;
    try {
      await navigator.clipboard.writeText(url);
      button.textContent = 'Link copied';
    } catch {
      window.prompt('Copy this public link', url);
    }
  });
});
