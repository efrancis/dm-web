#!/usr/bin/env python3
"""Resolve ReDMCSB version conditionals for one game version.

ReDMCSB (WIP 2021-02-06) builds every DM/CSB release from one source tree.
Version selection: COMPILE.H maps EXEID -> MEDIA number + EXETYPE, MEDIA.H
includes MEDIA<nn>.H, which #defines every MEDIAxxx_<list> symbol whose list
contains that media (e.g. MEDIA41.H for A36M = Amiga DM 3.6 multilanguage).

This script evaluates only #if/#ifdef/#ifndef/#elif directives whose
identifiers are all known (MEDIAxxx_*, MEDIA, EXETYPE, Cnn_* exe types,
NOCOPYPROTECTION, THINK_C, ANSI_COMPILER, PC_FIX_CODE_SIZE, X68000).
Anything else (include guards, DETACH, ANOMALY_*...) is passed through.

Usage:
  python3 -I redmcsb-pp.py <Common/Source dir> <out dir> [--media A36M]
          [--exetype C03_GAME] [--nocopyprotection] [--think-c]
"""
import argparse
import os
import re
import sys

p = argparse.ArgumentParser()
p.add_argument('src')
p.add_argument('out')
p.add_argument('--media', default='A36M')
p.add_argument('--exetype', default='C03_GAME')
p.add_argument('--nocopyprotection', action='store_true')
p.add_argument('--annotate', action='store_true',
               help='keep the comment of resolved directives (BUG/CHANGE notes) as /* pp: ... */')
p.add_argument('--think-c', action='store_true',
               help='define THINK_C/ANSI_COMPILER (Amiga 3.x, Mac-built executables)')
a = p.parse_args()


def read(path):
    with open(path, 'rb') as f:
        return f.read().decode('latin-1').replace('\r\n', '\n').replace('\r', '\n')


# Media name -> number, from MEDIA.H ("#if MEDIA == 41 /* A36M */")
media_h = read(os.path.join(a.src, 'MEDIA.H'))
media_num = {m.group(2): int(m.group(1))
             for m in re.finditer(r'#if MEDIA == (\d+) /\* (\w+) \*/', media_h)}
if a.media not in media_num:
    sys.exit('unknown media %s; known: %s' % (a.media, ' '.join(sorted(media_num))))
num = media_num[a.media]
media_defs = set(re.findall(r'#define (MEDIA\d+_\w+)', read(os.path.join(a.src, 'MEDIA%d.H' % num))))

compile_h = read(os.path.join(a.src, 'COMPILE.H'))
values = {k: int(v) for k, v in re.findall(r'#define (C\d\d_\w+)\s+(\d+)', compile_h)}
values['MEDIA'] = num
values['EXETYPE'] = values[a.exetype]
defined = set(media_defs) | {'MEDIA', 'EXETYPE'}
known = {'NOCOPYPROTECTION', 'THINK_C', 'ANSI_COMPILER', 'PC_FIX_CODE_SIZE', 'X68000', 'MEDIA', 'EXETYPE'}
if a.nocopyprotection:
    defined.add('NOCOPYPROTECTION')
if a.think_c:
    defined |= {'THINK_C', 'ANSI_COMPILER'}
# Any MEDIAxxx_ symbol not in the set is known-undefined.
is_known = lambda s: s in known or s in values or re.match(r'MEDIA\d+_', s)

ID = re.compile(r'[A-Za-z_]\w*')


def evaluate(expr):
    """Return True/False, or None if the expression uses unknown symbols."""
    expr = re.sub(r'/\*.*?\*/', '', expr).split('//')[0].strip()

    def dfn(m):
        s = m.group(1)
        if not is_known(s):
            raise KeyError(s)
        return '1' if s in defined else '0'
    try:
        e = re.sub(r'defined\s*\(?\s*(\w+)\s*\)?', dfn, expr)
        def ident(m):
            s = m.group(0)
            if s in values:
                return str(values[s])
            if is_known(s):  # known but valueless macro
                return '0'
            raise KeyError(s)
        e = ID.sub(ident, e)
    except KeyError:
        return None
    e = e.replace('&&', ' and ').replace('||', ' or ').replace('!=', ' NE ').replace('!', ' not ').replace(' NE ', '!=')
    return bool(eval(e, {'__builtins__': {}}))


def note(out, rest, prefix):
    m = re.search(r'/\*(.*?)\*/', rest)
    if a.annotate and m and m.group(1).strip():
        out.append('/* pp: %s%s */' % (prefix, m.group(1).strip()))


DIRECTIVE = re.compile(r'^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*)$')


def process(text):
    out = []
    # stack entries: [kind, parent_active, taken, active]; kind 'eval' or 'pass'
    stack = []
    active = lambda: stack[-1][3] if stack else True
    lines = text.split('\n')
    i = 0
    while i < len(lines):
        line = lines[i]
        # join continuation lines for directives
        full = line
        while full.endswith('\\') and i + 1 < len(lines) and DIRECTIVE.match(line):
            i += 1
            full = full[:-1] + lines[i]
        m = DIRECTIVE.match(full)
        i += 1
        if not m:
            if active():
                out.append(line)
            continue
        d, rest = m.group(1), m.group(2)
        if d in ('ifdef', 'ifndef', 'if'):
            parent = active()
            if d == 'if':
                r = evaluate(rest)
            else:
                sym = rest.split()[0] if rest.split() else ''
                r = (sym in defined) if is_known(sym) else None
                if r is not None and d == 'ifndef':
                    r = not r
            if r is None:
                stack.append(['pass', parent, False, parent])
                if parent:
                    out.append(full)
            else:
                stack.append(['eval', parent, r, parent and r, rest])
                if parent and r:
                    note(out, rest, '')
        elif d == 'elif':
            s = stack[-1]
            if s[0] == 'pass':
                if s[1]:
                    out.append(full)
                continue
            r = evaluate(rest)
            if r is None:
                # Unknown elif after evaluated branches: give up on resolving.
                r = False
                out.append('/* redmcsb-pp: unresolved ' + full.strip() + ' */')
            s[3] = s[1] and not s[2] and r
            s[2] = s[2] or r
            if s[3]:
                note(out, rest, '')
        elif d == 'else':
            s = stack[-1]
            if s[0] == 'pass':
                if s[1]:
                    out.append(full)
            else:
                s[3] = s[1] and not s[2]
                s[2] = True
                if s[3]:
                    note(out, s[4], 'NOT: ')
        elif d == 'endif':
            s = stack.pop()
            if s[0] == 'pass' and s[1]:
                out.append(full)
    if stack:
        print('warning: unbalanced #if', file=sys.stderr)
    # Collapse runs of blank lines left by removed blocks.
    return re.sub(r'\n{3,}', '\n\n', '\n'.join(out))


os.makedirs(a.out, exist_ok=True)
n = 0
for name in sorted(os.listdir(a.src)):
    if not re.search(r'\.(C|H)$', name, re.I):
        continue
    result = process(read(os.path.join(a.src, name)))
    if result.strip():
        with open(os.path.join(a.out, name), 'w', encoding='latin-1') as f:
            f.write(result)
        n += 1
print('%s (MEDIA %d, %d symbols, %s): wrote %d files to %s' % (a.media, num, len(media_defs), a.exetype, n, a.out))
