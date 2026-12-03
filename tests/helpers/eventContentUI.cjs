const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const { transformSync } = require('next/dist/build/swc');

// Chạy JSX thật với state trong bộ nhớ để kiểm payload và nội dung, không cần mở Next hay trình duyệt.
function component(relative, mocks = {}, globals = {}) {
  const filename = path.resolve(__dirname, '../..', relative);
  const states = []; let cursor = 0;
  let effects = [];
  const useState = initial => {
    const index = cursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
  };
  const code = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  const module = { exports: {} };
  const useRef = initial => useState(() => ({ current: initial }))[0];
  const useLayoutEffect = effect => { effects.push(effect); };
  const useEffect = (effect, deps) => {
    const previous = useRef();
    if (!previous.current || deps.some((item, i) => item !== previous.current[i])) { previous.current = deps; effects.push(effect); }
  };
  const localRequire = name => name in mocks ? mocks[name] : name === 'react' ? { ...React, useState, useRef, useLayoutEffect, useEffect, use: value => value } : name.endsWith('.css') ? {} : require(require.resolve(name, { paths: [path.dirname(filename)] }));
  vm.runInNewContext(`(function(require, module, exports) { ${code}\n})`, { console, Date, URL, ...globals })(localRequire, module, module.exports);
  return props => { cursor = 0; effects = []; const tree = module.exports.default(props); effects.forEach(effect => effect()); return tree; };
}
function nodes(tree, predicate) {
  if (tree == null || typeof tree === 'boolean') return [];
  if (Array.isArray(tree)) return tree.flatMap(child => nodes(child, predicate));
  if (typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (Array.isArray(tree)) return tree.map(text).join('');
  return typeof tree === 'object' ? text(tree.props?.children) : String(tree);
}
module.exports = { component, nodes, text };
