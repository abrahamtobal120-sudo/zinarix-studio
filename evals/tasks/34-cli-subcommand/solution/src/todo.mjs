#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = 'todos.json';
const load = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : []);
const save = (items) => writeFileSync(FILE, JSON.stringify(items, null, 2) + '\n');

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'add') {
  const text = args.join(' ').trim();
  if (!text) {
    console.error('error: nothing to add');
    process.exit(1);
  }
  const items = load();
  items.push({ text });
  save(items);
  console.log(`added #${items.length}`);
} else if (cmd === 'list') {
  const pending = args.includes('--pending');
  load().forEach((item, i) => {
    if (pending && item.done) return;
    console.log(`${i + 1}. [${item.done ? 'x' : ' '}] ${item.text}`);
  });
} else if (cmd === 'done') {
  const items = load();
  const n = Number(args[0]);
  if (!Number.isInteger(n) || n < 1 || n > items.length) {
    console.error(`error: no todo #${args[0] ?? ''}`);
    process.exit(1);
  }
  items[n - 1].done = true;
  save(items);
  console.log(`done #${n}`);
} else {
  console.error('usage: todo add <text> | list [--pending] | done <n>');
  process.exit(1);
}
