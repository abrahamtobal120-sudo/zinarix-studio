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
  load().forEach((item, i) => console.log(`${i + 1}. ${item.text}`));
} else {
  console.error('usage: todo add <text> | list');
  process.exit(1);
}
