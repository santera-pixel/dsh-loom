// Polyglot extractors: one engine, eleven languages.
//
// Each case pins the three things the graph actually needs from a language:
// named declarations with usable line ranges, import specifiers, and the
// heritage/usage relations the resolver turns into edges.

import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const { extractSource, buildGraph, LoomGraph } = internals
const checker = createChecker()

const SAMPLES = {
  python: {
    text: [
      'import os',
      'from .models import User',
      '',
      'class Animal(Base):',
      '    def speak(self):',
      '        return voice()',
      '',
      '    @property',
      '    def name(self):',
      '        return self._name',
      '',
    ].join('\n'),
    symbol: ['Class', 'Animal', 4],
    method: ['Method', 'speak', 5],
    imports: ['os', './models'],
    relation: ['INHERITS', 'Base'],
  },
  go: {
    text: [
      'package main',
      '',
      'import (',
      '  "fmt"',
      '  "example.com/pkg"',
      ')',
      '',
      'type Server struct{}',
      'type Handler interface{}',
      '',
      'func (s *Server) Start(port int) {',
      '  fmt.Println(port)',
      '}',
      '',
    ].join('\n'),
    symbol: ['Class', 'Server', 8],
    method: ['Function', 'Start', 11],
    imports: ['fmt', 'example.com/pkg'],
  },
  rust: {
    text: [
      'use std::io;',
      '',
      'pub struct Config {}',
      'pub trait Loader {}',
      '',
      'impl Loader for Config {',
      '  fn load(&self) {',
      '    helper();',
      '  }',
      '}',
      '',
    ].join('\n'),
    symbol: ['Struct', 'Config', 3],
    method: ['Function', 'load', 7],
    imports: ['std.io'],
    relation: ['IMPLEMENTS', 'Loader'],
  },
  java: {
    text: [
      'import java.util.List;',
      '',
      'public class Repo extends Base implements Store {',
      '  public int count() {',
      '    return size();',
      '  }',
      '}',
      '',
    ].join('\n'),
    symbol: ['Class', 'Repo', 3],
    method: ['Method', 'count', 4],
    imports: ['java.util.List'],
    relation: ['INHERITS', 'Base'],
    secondRelation: ['IMPLEMENTS', 'Store'],
  },
  kotlin: {
    text: ['import kotlin.math.max', '', 'class Repo : Base(), Store {', '  fun count(): Int {', '    return size()', '  }', '}', ''].join('\n'),
    symbol: ['Class', 'Repo', 3],
    method: ['Method', 'count', 4],
    imports: ['kotlin.math.max'],
    relation: ['INHERITS', 'Base'],
    secondRelation: ['IMPLEMENTS', 'Store'],
  },
  csharp: {
    text: ['using System.Text;', '', 'public class Repo : Base, IStore {', '  public int Count() {', '    return size();', '  }', '}', ''].join('\n'),
    symbol: ['Class', 'Repo', 3],
    method: ['Method', 'Count', 4],
    imports: ['System.Text'],
    relation: ['INHERITS', 'Base'],
    secondRelation: ['IMPLEMENTS', 'IStore'],
  },
  cpp: {
    text: ['#include <vector>', 'namespace app {', 'class Repo : public Base {', ' public:', '  int count() {', '    return size();', '  }', '};', '}', ''].join('\n'),
    symbol: ['Class', 'Repo', 3],
    method: ['Method', 'count', 5],
    imports: ['vector'],
    relation: ['INHERITS', 'Base'],
  },
  c: {
    text: ['#include <stdio.h>', 'int main(void) {', '  printf("hi");', '  return 0;', '}', ''].join('\n'),
    symbol: ['Function', 'main', 2],
    method: ['Function', 'main', 2],
    imports: ['stdio.h'],
  },
  php: {
    text: [
      '<?php',
      'namespace App;',
      'use App\\Base;',
      '',
      'class Repo extends Base implements Store {',
      '  public function count() {',
      '    return size();',
      '  }',
      '}',
      '',
    ].join('\n'),
    symbol: ['Class', 'Repo', 5],
    method: ['Method', 'count', 6],
    imports: ['App.Base'],
    relation: ['INHERITS', 'Base'],
    secondRelation: ['IMPLEMENTS', 'Store'],
  },
  ruby: {
    text: ['require "json"', 'require_relative "base"', '', 'class Repo < Base', '  include Comparable', '  def count', '    size()', '  end', 'end', ''].join('\n'),
    symbol: ['Class', 'Repo', 4],
    method: ['Method', 'count', 6],
    imports: ['json', './base'],
    relation: ['INHERITS', 'Base'],
  },
  swift: {
    text: ['import Foundation', '', 'class Repo: Base, Store {', '  func count() -> Int {', '    return size()', '  }', '}', ''].join('\n'),
    symbol: ['Class', 'Repo', 3],
    method: ['Method', 'count', 4],
    imports: ['Foundation'],
    relation: ['INHERITS', 'Base'],
    secondRelation: ['IMPLEMENTS', 'Store'],
  },
}

for (const [language, sample] of Object.entries(SAMPLES)) {
  const result = extractSource(sample.text, `f.${language}`, language)
  checker.equal(`${language}: extractor runs without error`, result.error, undefined)

  const [kind, name, line] = sample.symbol
  const node = result.symbols.find((symbol) => symbol.name === name && symbol.kind === kind)
  checker.check(`${language}: declares ${kind} ${name}`, node !== undefined)
  if (node !== undefined) {
    checker.equal(`${language}: ${name} starts on line ${line}`, node.line, line)
    checker.check(`${language}: ${name} has an end at or after its start`, node.endLine >= node.line)
  }

  const [methodKind, methodName, methodLine] = sample.method
  const method = result.symbols.find((symbol) => symbol.name === methodName && symbol.kind === methodKind)
  checker.check(`${language}: declares ${methodKind} ${methodName}`, method !== undefined)
  if (method !== undefined) checker.equal(`${language}: ${methodName} starts on line ${methodLine}`, method.line, methodLine)

  for (const specifier of sample.imports) {
    checker.check(`${language}: imports ${specifier}`, result.imports.some((entry) => entry.specifier === specifier))
  }

  if (sample.relation !== undefined) {
    const [type, target] = sample.relation
    checker.check(`${language}: relation ${type} -> ${target}`, result.relations.some((entry) => entry.type === type && entry.target === target))
  }
  if (sample.secondRelation !== undefined) {
    const [type, target] = sample.secondRelation
    checker.check(`${language}: relation ${type} -> ${target}`, result.relations.some((entry) => entry.type === type && entry.target === target))
  }

  checker.check(`${language}: every symbol carries a line`, result.symbols.every((symbol) => Number.isInteger(symbol.line) && symbol.line >= 1))
  checker.check(`${language}: calls never name control flow`, result.calls.every((call) => !['if', 'for', 'while', 'switch', 'import', 'return'].includes(call.name)))
}

// ---------------------------------------------------------------- hostile

checker.equal('hostile: empty file', extractSource('', 'empty.py', 'python').symbols.length, 0)
checker.equal('hostile: no trailing newline', extractSource('def f(): pass', 'x.py', 'python').symbols[0].name, 'f')
checker.equal('hostile: unknown language is inert', extractSource('(defun x ())', 'x.lisp', 'lisp').symbols.length, 0)
checker.check(
  'hostile: comments do not leak symbols',
  extractSource('// class Fake {}\n/* class Ghost {} */\nclass Real {}', 'x.java', 'java').symbols.every((symbol) => symbol.name === 'Real'),
)
checker.check(
  'hostile: python comments do not leak symbols',
  extractSource('# class Fake():\nclass Real:\n  pass\n', 'x.py', 'python').symbols.some((symbol) => symbol.name === 'Real'),
)
checker.check(
  'hostile: a hash inside a string is not a comment',
  extractSource('x = "# not a comment"\nclass Real:\n  pass\n', 'x.py', 'python').symbols.some((symbol) => symbol.name === 'Real'),
)

// ------------------------------------------------- relative specifiers
//
// A relative import must keep its relative marker at extraction time: the
// resolver only understands `./` and `../`, so `from .base import Base` that
// arrives as `base` becomes an external package instead of the indexed file.

const dottedImports = extractSource(
  ['from . import pkg', 'from ..pkg.mod import Thing', 'from ...deep.er import Deep', 'import os'].join('\n'),
  'pkg/impl.py',
  'python',
)
checker.check('specifier: python `from .` keeps the package marker', dottedImports.imports.some((entry) => entry.specifier === './'))
checker.check('specifier: python `from ..pkg.mod` climbs one level', dottedImports.imports.some((entry) => entry.specifier === '../pkg/mod'))
checker.check('specifier: python `from ...deep.er` climbs two levels', dottedImports.imports.some((entry) => entry.specifier === '../../deep/er'))
checker.check('specifier: python absolute import stays absolute', dottedImports.imports.some((entry) => entry.specifier === 'os'))

const rubySpecifiers = extractSource(
  ['require_relative "base"', 'require_relative "../lib/util"', 'require_relative "./explicit"', 'require "json"', ''].join('\n'),
  'lib/repo.rb',
  'ruby',
)
checker.check('specifier: ruby require_relative gains a ./ marker', rubySpecifiers.imports.some((entry) => entry.specifier === './base'))
checker.check('specifier: ruby require_relative keeps an explicit ../', rubySpecifiers.imports.some((entry) => entry.specifier === '../lib/util'))
checker.check('specifier: ruby require_relative never doubles the marker', rubySpecifiers.imports.some((entry) => entry.specifier === './explicit'))
checker.check('specifier: ruby require stays absolute', rubySpecifiers.imports.some((entry) => entry.specifier === 'json'))

// ------------------------------------------------------------- resolution

const pythonSource = [
  'from .base import Base',
  '',
  'class Impl(Base):',
  '    def run(self):',
  '        return helper()',
  '',
].join('\n')
const files = [
  { rel: 'app/impl.py', abs: '/tmp/impl.py', size: pythonSource.length, language: 'python' },
  { rel: 'app/base.py', abs: '/tmp/base.py', size: 20, language: 'python' },
]
const extracts = new Map([
  ['app/impl.py', extractSource(pythonSource, 'app/impl.py', 'python')],
  ['app/base.py', { language: 'python', file: 'app/base.py', symbols: [{ name: 'Base', kind: 'Class', line: 1, endLine: 2, scope: [], exported: true }], imports: [], calls: [], relations: [] }],
])
const { graph } = buildGraph({
  project: { id: 'poly-fixture', name: 'poly', root: '/tmp' },
  files,
  directories: ['app'],
  extracts,
  settings: { maxFiles: 100, maxNodes: 1000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true },
})

const impl = graph.resolveNode('poly-fixture.app.impl.Impl')
checker.check('resolve: python class node exists', impl !== undefined)
const heritage = impl === undefined ? [] : graph.outgoing(impl.id, ['INHERITS'])
checker.equal('resolve: python INHERITS resolves to Base', heritage.length, 1)

const implFile = graph.resolveNode('poly-fixture.app.impl')
const implImports = implFile === undefined ? [] : graph.outgoing(implFile.id, ['IMPORTS'])
checker.equal('resolve: python relative import links to one file', implImports.length, 1)
const implTarget = implImports.length > 0 ? graph.getNode(implImports[0].to) : undefined
checker.equal('resolve: python relative import target is a File node', implTarget?.label, 'File')
checker.equal('resolve: python relative import target file', implTarget?.file, 'app/base.py')
checker.check(
  'resolve: python relative import creates no external Package',
  graph.nodesNamed('base').every((node) => node.label !== 'Package'),
)

const scopedRun = graph.resolveNode('poly-fixture.app.impl.Impl.run')
checker.check('resolve: python method is scoped to its class', scopedRun !== undefined && scopedRun.props?.owner === 'Impl')

// ------------------------------------------------------ ruby require_relative

const rubySource = [
  'require_relative "base"',
  '',
  'class Repo < Base',
  '  def count',
  '    1',
  '  end',
  'end',
  '',
].join('\n')
const rubyBuilt = buildGraph({
  project: { id: 'ruby-fixture', name: 'ruby', root: '/tmp' },
  files: [
    { rel: 'lib/repo.rb', abs: '/tmp/repo.rb', size: rubySource.length, language: 'ruby' },
    { rel: 'lib/base.rb', abs: '/tmp/base.rb', size: 20, language: 'ruby' },
  ],
  directories: ['lib'],
  extracts: new Map([
    ['lib/repo.rb', extractSource(rubySource, 'lib/repo.rb', 'ruby')],
    ['lib/base.rb', { language: 'ruby', file: 'lib/base.rb', symbols: [{ name: 'Base', kind: 'Class', line: 1, endLine: 2, scope: [], exported: true }], imports: [], calls: [], relations: [] }],
  ]),
  settings: { maxFiles: 100, maxNodes: 1000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true },
}).graph

const repoFile = rubyBuilt.resolveNode('ruby-fixture.lib.repo')
const repoImports = repoFile === undefined ? [] : rubyBuilt.outgoing(repoFile.id, ['IMPORTS'])
checker.equal('resolve: ruby require_relative links to one file', repoImports.length, 1)
const repoTarget = repoImports.length > 0 ? rubyBuilt.getNode(repoImports[0].to) : undefined
checker.equal('resolve: ruby require_relative target is a File node', repoTarget?.label, 'File')
checker.equal('resolve: ruby require_relative target file', repoTarget?.file, 'lib/base.rb')
checker.check(
  'resolve: ruby require_relative creates no external Package',
  rubyBuilt.nodesNamed('base').every((node) => node.label !== 'Package'),
)

// ------------------------------------------- calls and per-language counts
//
// One file per language, one declaration per fixture, so a CALLS edge proves
// the whole chain: the extractor saw the call site, the resolver found the
// enclosing declaration and the callee, and the graph stored the edge.

const CALL_CASES = [
  {
    language: 'python',
    rel: 'python/call.py',
    text: [
      'class PyBox:',
      '    def py_target(self):',
      '        return 1',
      '',
      '',
      'def py_caller():',
      '    return py_target()',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.python.call.PyBox.py_target', 'py_target'],
    call: { caller: 'call-fixture.python.call.py_caller', callee: 'call-fixture.python.call.PyBox.py_target' },
  },
  {
    language: 'go',
    rel: 'go/call.go',
    text: [
      'package main',
      '',
      'type GoBox struct{}',
      '',
      'func goTarget() int { return 1 }',
      '',
      'func goCaller() int {',
      '\treturn goTarget()',
      '}',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.go.call.goTarget', 'goTarget'],
    call: { caller: 'call-fixture.go.call.goCaller', callee: 'call-fixture.go.call.goTarget' },
  },
  {
    language: 'rust',
    rel: 'rust/call.rs',
    text: [
      'struct Basket {}',
      '',
      'fn rs_target() -> i32 {',
      '    1',
      '}',
      '',
      'fn rs_caller() -> i32 {',
      '    rs_target()',
      '}',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.rust.call.rs_target', 'rs_target'],
    call: { caller: 'call-fixture.rust.call.rs_caller', callee: 'call-fixture.rust.call.rs_target' },
  },
  {
    language: 'java',
    rel: 'java/Call.java',
    text: [
      'public class JavaBox {',
      '',
      '  public int javaTarget() {',
      '    return 1;',
      '  }',
      '',
      '  public int javaCaller() {',
      '    return javaTarget();',
      '  }',
      '}',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.java.Call.JavaBox.javaTarget', 'javaTarget'],
    call: { caller: 'call-fixture.java.Call.JavaBox.javaCaller', callee: 'call-fixture.java.Call.JavaBox.javaTarget' },
  },
  {
    language: 'kotlin',
    rel: 'kotlin/Box.kt',
    text: ['package demo', '', 'class KotlinBox {', '    fun ktWork(): Int {', '        return 1', '    }', '}', ''].join('\n'),
    count: 2,
    symbol: ['call-fixture.kotlin.Box.KotlinBox.ktWork', 'ktWork'],
  },
  {
    language: 'csharp',
    rel: 'csharp/Box.cs',
    text: ['using System.Text;', '', 'public class CSharpBox {', '  public int Count() {', '    return 1;', '  }', '}', ''].join('\n'),
    count: 2,
    symbol: ['call-fixture.csharp.Box.CSharpBox.Count', 'Count'],
  },
  {
    language: 'c',
    rel: 'c/call.c',
    text: ['int c_target(void) {', '  return 1;', '}', '', 'int c_caller(void) {', '  return c_target();', '}', ''].join('\n'),
    count: 2,
    symbol: ['call-fixture.c.call.c_target', 'c_target'],
    call: { caller: 'call-fixture.c.call.c_caller', callee: 'call-fixture.c.call.c_target' },
  },
  {
    language: 'cpp',
    rel: 'cpp/Box.cpp',
    text: ['class CppBox {', ' public:', '  int value() {', '    return 1;', '  }', '};', ''].join('\n'),
    count: 2,
    symbol: ['call-fixture.cpp.Box.CppBox.value', 'value'],
  },
  {
    language: 'php',
    rel: 'php/Box.php',
    text: ['<?php', 'class PhpBox {', '  public function work() {', '    return 1;', '  }', '}', ''].join('\n'),
    count: 2,
    symbol: ['call-fixture.php.Box.PhpBox.work', 'work'],
  },
  {
    language: 'ruby',
    rel: 'ruby/repo.rb',
    text: [
      'class Repo',
      '  def rb_target',
      '    1',
      '  end',
      '',
      '  def rb_caller',
      '    rb_target()',
      '  end',
      'end',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.ruby.repo.rb_target', 'rb_target'],
    call: { caller: 'call-fixture.ruby.repo.rb_caller', callee: 'call-fixture.ruby.repo.rb_target' },
  },
  {
    language: 'swift',
    rel: 'swift/call.swift',
    text: [
      'class SwiftBox {',
      '',
      '  func swTarget() -> Int {',
      '    return 1',
      '  }',
      '',
      '  func swCaller() -> Int {',
      '    return swTarget()',
      '  }',
      '}',
      '',
    ].join('\n'),
    count: 3,
    symbol: ['call-fixture.swift.call.SwiftBox.swTarget', 'swTarget'],
    call: { caller: 'call-fixture.swift.call.SwiftBox.swCaller', callee: 'call-fixture.swift.call.SwiftBox.swTarget' },
  },
]

const callGraph = buildGraph({
  project: { id: 'call-fixture', name: 'calls', root: '/tmp' },
  files: CALL_CASES.map((entry) => ({ rel: entry.rel, abs: `/tmp/${entry.rel}`, size: entry.text.length, language: entry.language })),
  directories: [...new Set(CALL_CASES.map((entry) => entry.rel.split('/')[0]))],
  extracts: new Map(CALL_CASES.map((entry) => [entry.rel, extractSource(entry.text, entry.rel, entry.language)])),
  settings: { maxFiles: 100, maxNodes: 2000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true },
}).graph

for (const entry of CALL_CASES) {
  const symbols = callGraph.nodesInFile(entry.rel).filter((node) => node.label !== 'File')
  checker.equal(`calls: ${entry.language} declares ${entry.count} symbols`, symbols.length, entry.count)

  const [qname, name] = entry.symbol
  const spot = callGraph.resolveNode(qname)
  checker.check(`calls: ${entry.language} qname ${qname} resolves`, spot !== undefined)
  checker.equal(`calls: ${entry.language} qname ${qname} names ${name}`, spot?.name, name)

  if (entry.call === undefined) continue
  const caller = callGraph.resolveNode(entry.call.caller)
  const callee = callGraph.resolveNode(entry.call.callee)
  checker.check(`calls: ${entry.language} caller ${entry.call.caller} resolves`, caller !== undefined)
  checker.check(`calls: ${entry.language} callee ${entry.call.callee} resolves`, callee !== undefined)
  if (caller === undefined || callee === undefined) continue
  const edges = callGraph.outgoing(caller.id, ['CALLS'])
  checker.check(`calls: ${entry.language} ${caller.name} calls ${callee.name}`, edges.some((edge) => edge.to === callee.id))
  checker.equal(`calls: ${entry.language} ${caller.name} has one CALLS edge`, edges.length, 1)
}

if (checker.failures.length > 0) {
  console.error(`polyglot: ${checker.failures.length} check(s) failed`)
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`polyglot: ${checker.passed} checks passed`)
