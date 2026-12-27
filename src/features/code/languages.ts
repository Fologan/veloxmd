// =============================================================================
// Lenguajes que se saben colorear. Cada uno dice cómo son sus comentarios, sus
// cadenas y sus palabras; el resto lo hace el mismo recorrido (highlight.ts).
// =============================================================================

export interface StringRule {
  open: string
  close: string
  /** Puede seguir en la línea siguiente. */
  multiline?: boolean
  /** La barra invertida no escapa (cadenas crudas). */
  raw?: boolean
}

export interface CodeLanguage {
  /** `c`: recorrido general; los demás tienen el suyo. */
  family: 'c' | 'markup' | 'css' | 'yaml' | 'ini' | 'diff' | 'markdown'
  line?: string[]
  block?: Array<[string, string]>
  strings?: StringRule[]
  keywords?: Set<string>
  types?: Set<string>
  constants?: Set<string>
  /** Las palabras no distinguen mayúsculas (SQL, PowerShell…). */
  ignoreCase?: boolean
  /** `$nombre` es una variable. */
  dollar?: boolean
  /** `@nombre` es un decorador o una anotación. */
  at?: boolean
  /** Las cadenas a la izquierda de `:` son claves (JSON). */
  keys?: boolean
  /** Líneas que empiezan por `#` son directivas (C). */
  directives?: boolean
}

const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean))
const DOUBLE: StringRule = { open: '"', close: '"' }
const SINGLE: StringRule = { open: "'", close: "'" }
const BACKTICK: StringRule = { open: '`', close: '`', multiline: true }
const C_BLOCK: Array<[string, string]> = [['/*', '*/']]
const C_TYPES = 'int char float double void bool boolean long short unsigned signed byte string size_t'

const JS_WORDS = `as async await break case catch class const continue debugger default delete do else export extends finally for from
  function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield`
const JS_CONSTANTS = words('true false null undefined NaN Infinity')

const javascript: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [DOUBLE, SINGLE, BACKTICK], keywords: words(JS_WORDS), constants: JS_CONSTANTS, at: true,
}
const typescript: CodeLanguage = {
  ...javascript,
  keywords: words(`${JS_WORDS} abstract declare enum implements interface is keyof namespace override private protected public readonly satisfies type`),
  types: words('any bigint boolean never number object string symbol unknown void'),
}
const python: CodeLanguage = {
  family: 'c', line: ['#'],
  strings: [{ open: '"""', close: '"""', multiline: true }, { open: "'''", close: "'''", multiline: true }, DOUBLE, SINGLE],
  keywords: words(`and as assert async await break case class continue def del elif else except finally for from global if import in is
    lambda match nonlocal not or pass raise return try while with yield`),
  types: words('bool bytes dict float frozenset int list object set str tuple type'), constants: words('True False None self cls'), at: true,
}
const c: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [DOUBLE, SINGLE], directives: true,
  keywords: words(`auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static
    struct switch typedef union volatile while`),
  types: words(C_TYPES), constants: words('NULL true false'),
}
const cpp: CodeLanguage = {
  ...c,
  keywords: words(`${[...c.keywords!].join(' ')} alignas alignof catch class concept consteval constexpr const_cast co_await co_return
    co_yield decltype delete dynamic_cast explicit export final friend import module mutable namespace new noexcept operator override
    private protected public reinterpret_cast requires static_cast template this throw try typeid typename using virtual`),
  constants: words('NULL nullptr true false'),
}
const csharp: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [{ open: '"""', close: '"""', multiline: true }, { open: '@"', close: '"', multiline: true, raw: true }, DOUBLE, SINGLE], directives: true,
  keywords: words(`abstract as async await base break case catch checked class const continue default delegate do else enum event explicit
    extern finally fixed for foreach get goto if implicit in init interface internal is lock namespace new operator out override params
    partial private protected public readonly record ref required return sealed set sizeof stackalloc static struct switch this throw try
    typeof unchecked unsafe using var virtual volatile when where while with yield`),
  types: words(`${C_TYPES} decimal dynamic object sbyte uint ulong ushort nint`), constants: words('null true false'),
}
const java: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [{ open: '"""', close: '"""', multiline: true }, DOUBLE, SINGLE], at: true,
  keywords: words(`abstract assert break case catch class continue default do else enum exports extends final finally for if implements
    import instanceof interface module native new non-sealed package permits private protected public record requires return sealed static
    strictfp super switch synchronized this throw throws transient try var volatile while yield`),
  types: words('boolean byte char double float int long short void String Object'), constants: words('null true false'),
}
const kotlin: CodeLanguage = {
  ...java,
  keywords: words(`abstract actual annotation as break by catch class companion const constructor continue crossinline data do else enum
    expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open
    operator out override package private protected public reified return sealed set super suspend this throw try typealias val var vararg
    when where while`),
  types: words('Any Boolean Byte Char Double Float Int Long Nothing Short String Unit'),
}
const go: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [DOUBLE, SINGLE, { ...BACKTICK, raw: true }],
  keywords: words(`break case chan const continue default defer else fallthrough for func go goto if import interface map package range
    return select struct switch type var`),
  types: words(`any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16
    uint32 uint64 uintptr`), constants: words('true false nil iota'),
}
const rust: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [{ open: 'r#"', close: '"#', multiline: true, raw: true }, { open: '"', close: '"', multiline: true }],
  keywords: words(`as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref
    return static struct super trait type union unsafe use where while`),
  types: words(`bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize String Vec Option Result Box Self`),
  constants: words('true false None Some Ok Err self'),
}
const swift: CodeLanguage = {
  family: 'c', line: ['//'], block: C_BLOCK, strings: [{ open: '"""', close: '"""', multiline: true }, DOUBLE], at: true,
  keywords: words(`actor any as associatedtype async await break case catch class continue convenience default defer deinit do dynamic else
    enum extension fallthrough fileprivate final for func get guard if import in indirect infix init inout internal is lazy let mutating
    nonisolated open operator override postfix prefix private protocol public repeat required rethrows return set some static struct
    subscript super switch throw throws try typealias unowned var weak where while`),
  types: words('Any Bool Character Double Float Int String Void Array Dictionary Set'), constants: words('nil true false self Self'),
}
const dart: CodeLanguage = {
  ...java, strings: [{ open: "'''", close: "'''", multiline: true }, { open: '"""', close: '"""', multiline: true }, DOUBLE, SINGLE],
  keywords: words(`abstract as assert async await base break case catch class const continue covariant default deferred do else enum export
    extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator
    part required rethrow return sealed set show static super switch sync this throw try typedef var when while with yield`),
  types: words('bool double dynamic int num void String List Map Set Future Stream Object'),
}
const php: CodeLanguage = {
  family: 'c', line: ['//', '#'], block: C_BLOCK, strings: [DOUBLE, SINGLE], dollar: true,
  keywords: words(`abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty
    enddeclare endfor endforeach endif endswitch endwhile enum extends final finally fn for foreach function global goto if implements
    include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require
    require_once return static switch throw trait try unset use var while xor yield`),
  types: words('bool float int iterable mixed never object string void'), constants: words('true false null TRUE FALSE NULL'),
}
const ruby: CodeLanguage = {
  family: 'c', line: ['#'], strings: [DOUBLE, SINGLE, { open: '`', close: '`' }], at: true, dollar: true,
  keywords: words(`alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry
    return super then undef unless until when while yield attr_accessor attr_reader attr_writer include extend require require_relative
    private protected public raise`), constants: words('true false nil self'),
}
const shell: CodeLanguage = {
  family: 'c', line: ['#'], strings: [{ ...DOUBLE, multiline: true }, { ...SINGLE, multiline: true, raw: true }], dollar: true,
  keywords: words(`case do done elif else esac fi for function if in select then until while alias break cd continue declare echo eval exec
    exit export local printf read readonly return set shift source trap unset`), constants: words('true false'),
}
const powershell: CodeLanguage = {
  family: 'c', line: ['#'], block: [['<#', '#>']], strings: [{ open: '@"', close: '"@', multiline: true }, { open: "@'", close: "'@", multiline: true, raw: true }, { ...DOUBLE, raw: true }, { ...SINGLE, raw: true }], dollar: true, ignoreCase: true,
  keywords: words(`begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function
    if in param process return switch throw trap try until using while`),
}
const batch: CodeLanguage = {
  family: 'c', line: ['::', 'rem ', 'REM '], strings: [DOUBLE], ignoreCase: true,
  keywords: words('call cd cls copy del do echo else endlocal errorlevel exist exit for goto if in mkdir move not pause popd pushd ren rmdir set setlocal shift start type'),
}
const sql: CodeLanguage = {
  family: 'c', line: ['--'], block: C_BLOCK, strings: [{ ...SINGLE, multiline: true }, DOUBLE, { open: '`', close: '`' }], ignoreCase: true,
  keywords: words(`add all alter and any as asc begin between by cascade case check collate column commit constraint create cross current
    database default delete desc distinct drop else end exists explain foreign from full function grant group having if in index inner
    insert intersect into is join key left like limit not of offset on or order outer over partition primary procedure references
    returning revoke right rollback row rows select set table then to transaction trigger truncate union unique update using values view
    when where with`),
  types: words('bigint blob boolean bytea char date datetime decimal double float int integer json jsonb numeric real serial smallint text time timestamp timestamptz uuid varchar'),
  constants: words('true false null'),
}
const lua: CodeLanguage = {
  family: 'c', line: ['--'], block: [['--[[', ']]']], strings: [{ open: '[[', close: ']]', multiline: true, raw: true }, DOUBLE, SINGLE],
  keywords: words('and break do else elseif end for function goto if in local not or repeat return then until while'), constants: words('true false nil self'),
}
const r: CodeLanguage = {
  family: 'c', line: ['#'], strings: [DOUBLE, SINGLE], keywords: words('break else for function if in next repeat return while library require'),
  constants: words('TRUE FALSE NULL NA Inf NaN'),
}
const perl: CodeLanguage = {
  family: 'c', line: ['#'], strings: [DOUBLE, SINGLE], dollar: true,
  keywords: words('and cmp continue do else elsif eq for foreach ge gt if last le lt local my ne next no not or our package print redo require return sub unless until use while xor'),
}
const scala: CodeLanguage = {
  ...java,
  keywords: words(`abstract case catch class def do else enum export extends extension final finally for forSome given if implicit import
    infix inline lazy match new object open opaque override package private protected return sealed super then this throw trait
    transparent try type using val var while with yield`),
  types: words('Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Short String Unit List Map Option Seq Set'),
}
const haskell: CodeLanguage = {
  family: 'c', line: ['--'], block: [['{-', '-}']], strings: [DOUBLE],
  keywords: words('case class data default deriving do else family forall foreign hiding if import in infix infixl infixr instance let module newtype of qualified then type where'),
  constants: words('True False Nothing Just'),
}
const elixir: CodeLanguage = {
  family: 'c', line: ['#'], strings: [{ open: '"""', close: '"""', multiline: true }, DOUBLE, SINGLE], at: true,
  keywords: words('after alias and case catch cond def defimpl defmacro defmodule defp defprotocol defstruct do else end fn for if import in not or quote raise receive require rescue try unless unquote use when with'),
  constants: words('true false nil'),
}
const julia: CodeLanguage = {
  family: 'c', line: ['#'], block: [['#=', '=#']], strings: [{ open: '"""', close: '"""', multiline: true }, DOUBLE], at: true,
  keywords: words('abstract baremodule begin break catch const continue do else elseif end export finally for function global if import in isa let local macro module mutable primitive quote return struct try type using where while'),
  constants: words('true false nothing missing NaN Inf'),
}
const zig: CodeLanguage = {
  family: 'c', line: ['//'], strings: [DOUBLE, SINGLE], at: true,
  keywords: words('align allowzero and anytype asm async await break catch comptime const continue defer else enum errdefer error export extern fn for if inline noalias or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while'),
  types: words('bool f16 f32 f64 i8 i16 i32 i64 isize u8 u16 u32 u64 usize void type'), constants: words('true false null undefined'),
}
const gdscript: CodeLanguage = {
  ...python,
  keywords: words('and as await break breakpoint class class_name const continue elif else enum extends for func if in is match not or pass return setget signal static super tool var when while export onready'),
  types: words('Array Color Dictionary Node Node2D Node3D NodePath String Vector2 Vector3 bool float int void'), constants: words('true false null self PI TAU INF NAN'), dollar: true,
}
const clojure: CodeLanguage = {
  family: 'c', line: [';'], strings: [{ ...DOUBLE, multiline: true }],
  keywords: words('def defn defn- defmacro defmulti defmethod defprotocol defrecord do doseq fn for if if-let let loop ns quote recur require try catch throw use when when-let when-not cond case'), constants: words('true false nil'),
}
const graphql: CodeLanguage = {
  family: 'c', line: ['#'], strings: [{ open: '"""', close: '"""', multiline: true }, DOUBLE], dollar: true, at: true,
  keywords: words('directive enum extend fragment implements input interface mutation on query scalar schema subscription type union'),
  types: words('Boolean Float ID Int String'), constants: words('true false null'),
}
const dockerfile: CodeLanguage = {
  family: 'c', line: ['#'], strings: [DOUBLE, SINGLE], dollar: true,
  keywords: words('ADD ARG AS CMD COPY ENTRYPOINT ENV EXPOSE FROM HEALTHCHECK LABEL MAINTAINER ONBUILD RUN SHELL STOPSIGNAL USER VOLUME WORKDIR'),
}
const makefile: CodeLanguage = {
  family: 'c', line: ['#'], strings: [DOUBLE, SINGLE], dollar: true,
  keywords: words('define else endef endif export ifdef ifeq ifndef ifneq include override unexport vpath'),
}
const latex: CodeLanguage = { family: 'c', line: ['%'], strings: [{ open: '$', close: '$' }] }
const matlab: CodeLanguage = {
  family: 'c', line: ['%'], block: [['%{', '%}']], strings: [DOUBLE, SINGLE],
  keywords: words('break case catch classdef continue else elseif end for function global if methods otherwise parfor persistent properties return switch try while'), constants: words('true false pi Inf NaN'),
}
const visualBasic: CodeLanguage = {
  family: 'c', line: ["'"], strings: [{ ...DOUBLE, raw: true }], ignoreCase: true,
  keywords: words('and as byref byval call case class const dim do each else elseif end enum exit for function get goto if imports in inherits is let loop me module namespace new next not of on option or private property protected public redim return select set shared step structure sub then throw to try until while with'),
  types: words('boolean byte date decimal double integer long object single string'), constants: words('true false nothing null'),
}
const json: CodeLanguage = { family: 'c', line: ['//'], block: C_BLOCK, strings: [DOUBLE], constants: words('true false null'), keys: true }
const css: CodeLanguage = { family: 'css', block: C_BLOCK, strings: [DOUBLE, SINGLE] }
const scss: CodeLanguage = { ...css, line: ['//'] }
const markup: CodeLanguage = { family: 'markup' }
const yaml: CodeLanguage = { family: 'yaml', constants: words('true false null yes no on off ~') }
const ini: CodeLanguage = { family: 'ini', constants: words('true false') }
const diff: CodeLanguage = { family: 'diff' }
const markdown: CodeLanguage = { family: 'markdown' }

const LANGUAGES: Readonly<Record<string, CodeLanguage>> = {
  javascript, js: javascript, mjs: javascript, cjs: javascript, node: javascript, jsx: javascript,
  typescript, ts: typescript, tsx: typescript, mts: typescript, cts: typescript,
  json, jsonc: json, json5: json, geojson: json,
  python, py: python, python3: python, gdscript, gd: gdscript,
  c, h: c, cpp, 'c++': cpp, cc: cpp, cxx: cpp, hpp: cpp, ino: cpp, arduino: cpp, glsl: c, hlsl: c, objectivec: cpp, objc: cpp, 'objective-c': cpp,
  csharp, cs: csharp, 'c#': csharp, java, kotlin, kt: kotlin, kts: kotlin, groovy: java, gradle: java,
  go, golang: go, rust, rs: rust, swift, dart, scala, zig, php, ruby, rb: ruby, crystal: ruby,
  bash: shell, sh: shell, shell, zsh: shell, console: shell, fish: shell, powershell, ps1: powershell, pwsh: powershell, ps: powershell,
  bat: batch, batch, cmd: batch, sql, mysql: sql, postgresql: sql, postgres: sql, pgsql: sql, sqlite: sql, plsql: sql,
  lua, r, perl, pl: perl, haskell, hs: haskell, elixir, ex: elixir, exs: elixir, julia, jl: julia,
  clojure, clj: clojure, lisp: clojure, scheme: clojure, graphql, gql: graphql,
  dockerfile, docker: dockerfile, makefile, make: makefile, mk: makefile,
  latex, tex: latex, matlab, octave: matlab, vb: visualBasic, vbnet: visualBasic, vba: visualBasic,
  css, scss, sass: scss, less: scss, html: markup, htm: markup, xhtml: markup, xml: markup, svg: markup, vue: markup, svelte: markup, astro: markup, plist: markup,
  yaml, yml: yaml, toml: ini, ini, conf: ini, properties: ini, env: ini, dotenv: ini, diff, patch: diff, markdown, md: markdown,
}

/** El lenguaje de una valla (su primera palabra), o `null` si no se sabe colorear. */
export function codeLanguage(name: string): CodeLanguage | null {
  return Object.prototype.hasOwnProperty.call(LANGUAGES, name) ? LANGUAGES[name] : null
}
