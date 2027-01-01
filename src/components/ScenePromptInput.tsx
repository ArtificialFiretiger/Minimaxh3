import { useEffect, useMemo, useRef } from 'react';

interface ScenePromptInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  subjectLabels: Map<number, string>;
  placeholder?: string;
  insertRequest?: { subjectNum: number; token: number } | null;
}

type SceneSegment =
  | { type: 'text'; text: string }
  | { type: 'subject'; subjectNum: number; raw: string };

const SUBJECT_TAG_RE = /<Subject\s+(\d+)>/gi;

function parseSceneSegments(text: string): SceneSegment[] {
  if (!text) return [];
  const segments: SceneSegment[] = [];
  let lastIndex = 0;
  SUBJECT_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SUBJECT_TAG_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    const subjectNum = parseInt(match[1], 10);
    segments.push({
      type: 'subject',
      subjectNum,
      raw: `<Subject ${subjectNum}>`,
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return segments;
}

function serializeChildNodes(root: Node): string {
  let out = '';
  const children = Array.from(root.childNodes);
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? '';
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const subjectTag = el.getAttribute('data-subject-tag');
      if (subjectTag) {
        out += subjectTag;
      } else if (el.tagName === 'BR') {
        if (!el.hasAttribute('data-trailing-br')) {
          out += '\n';
        }
      } else if (el.tagName === 'DIV' || el.tagName === 'P') {
        if (i > 0 && !out.endsWith('\n')) {
          out += '\n';
        }
        out += serializeChildNodes(el);
      } else {
        out += serializeChildNodes(el);
      }
    }
  }
  return out.replace(/\u200B/g, '');
}

function getSerializedOffsetFromRange(root: HTMLElement, targetContainer: Node, targetOffset: number): number {
  let offset = 0;
  let found = false;

  const walk = (node: Node): void => {
    if (found) return;
    if (node === targetContainer) {
      if (node.nodeType === Node.TEXT_NODE) {
        const textBefore = (node.textContent ?? '').slice(0, targetOffset).replace(/\u200B/g, '');
        offset += textBefore.length;
        found = true;
        return;
      }
      const children = Array.from(node.childNodes);
      const limit = Math.min(targetOffset, children.length);
      for (let i = 0; i < limit; i++) {
        offset += serializeNodeLength(children[i]);
      }
      found = true;
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.getAttribute('data-subject-tag')) {
        if (el.contains(targetContainer)) {
          offset += (el.getAttribute('data-subject-tag') || '').length;
          found = true;
          return;
        }
        offset += (el.getAttribute('data-subject-tag') || '').length;
        return;
      }
      if (el.tagName === 'BR') {
        if (!el.hasAttribute('data-trailing-br')) {
          offset += 1;
        }
        return;
      }
    }

    if (node.nodeType === Node.TEXT_NODE) {
      offset += (node.textContent ?? '').replace(/\u200B/g, '').length;
      return;
    }

    const children = Array.from(node.childNodes);
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
      if (found) return;
    }
  };

  walk(root);
  return offset;
}

function serializeNodeLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u200B/g, '').length;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    const tag = el.getAttribute('data-subject-tag');
    if (tag) return tag.length;
    if (el.tagName === 'BR') return el.hasAttribute('data-trailing-br') ? 0 : 1;
    let sum = 0;
    for (const child of Array.from(el.childNodes)) {
      sum += serializeNodeLength(child);
    }
    return sum;
  }
  return 0;
}

function setCaretAtSerializedOffset(root: HTMLElement, targetOffset: number): void {
  const selection = window.getSelection();
  if (!selection) return;

  let remaining = Math.max(0, targetOffset);
  const children = Array.from(root.childNodes);

  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.textContent ?? '').length;
      if (remaining <= len) {
        const range = document.createRange();
        range.setStart(node, remaining);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      remaining -= len;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.getAttribute('data-subject-tag');
      if (tag) {
        if (remaining === 0) {
          const range = document.createRange();
          range.setStart(root, i);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        if (remaining <= tag.length) {
          const range = document.createRange();
          range.setStart(root, i + 1);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        remaining -= tag.length;
      } else if (el.tagName === 'BR') {
        if (el.hasAttribute('data-trailing-br')) {
          const range = document.createRange();
          range.setStart(root, i);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        if (remaining === 0) {
          const range = document.createRange();
          range.setStart(root, i);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        remaining -= 1;
        if (remaining === 0) {
          const range = document.createRange();
          range.setStart(root, i + 1);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
      }
    }
  }

  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function ScenePromptInput({
  id,
  value,
  onChange,
  subjectLabels,
  placeholder,
  insertRequest,
}: ScenePromptInputProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastSerializedRef = useRef<string>('');
  const lastLabelsSigRef = useRef<string>('');
  const savedCaretOffsetRef = useRef<number | null>(null);
  const pendingCaretOffsetRef = useRef<number | null>(null);
  const lastHandledInsertTokenRef = useRef<number>(0);

  const labelsSignature = useMemo(() => {
    const entries = Array.from(subjectLabels.entries()).sort((a, b) => a[0] - b[0]);
    return JSON.stringify(entries);
  }, [subjectLabels]);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const valueRef = useRef(value);
  valueRef.current = value;

  const captureCaretOffset = () => {
    const root = editorRef.current;
    if (!root) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.startContainer)) return;
    savedCaretOffsetRef.current = getSerializedOffsetFromRange(
      root,
      range.startContainer,
      range.startOffset
    );
  };

  const renderDomFromValue = (nextValue: string, labels: Map<number, string>) => {
    const root = editorRef.current;
    if (!root) return;

    const segments = parseSceneSegments(nextValue);
    root.replaceChildren();

    for (const seg of segments) {
      if (seg.type === 'text') {
        const lines = seg.text.split('\n');
        lines.forEach((lineText, idx) => {
          if (idx > 0) {
            root.appendChild(document.createElement('br'));
          }
          if (lineText.length > 0) {
            root.appendChild(document.createTextNode(lineText));
          }
        });
      } else {
        const labelText = (labels.get(seg.subjectNum) || '').trim();
        const pill = document.createElement('span');
        pill.contentEditable = 'false';
        pill.setAttribute('data-subject-tag', seg.raw);
        pill.title = labelText
          ? `${seg.raw} - Label "${labelText}" (renders as ${seg.raw} in Final Prompt)`
          : `${seg.raw} (renders as ${seg.raw} in Final Prompt)`;
        pill.className =
          'inline-flex items-center gap-1 align-baseline mx-0.5 my-0.5 rounded-md border border-[#E59F3D]/55 bg-[#E59F3D]/15 px-2 py-0.5 text-xs font-medium text-[#FDE6B8] select-none leading-snug';

        const tagSpan = document.createElement('span');
        tagSpan.className = 'font-mono font-semibold text-[#E59F3D]';
        tagSpan.textContent = seg.raw;
        pill.appendChild(tagSpan);

        if (labelText) {
          const labelSpan = document.createElement('span');
          labelSpan.className = 'max-w-[200px] truncate text-[#F1F3F7]';
          labelSpan.textContent = `- Label "${labelText}"`;
          pill.appendChild(labelSpan);
        }

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.setAttribute('aria-label', `Remove ${seg.raw}`);
        removeBtn.className =
          'ml-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm text-[#C4CBD8] hover:bg-[#E59F3D]/30 hover:text-[#F1F3F7] focus:outline-none';
        removeBtn.textContent = '×';
        removeBtn.onmousedown = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        removeBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const currentRoot = editorRef.current;
          if (!currentRoot) return;
          const idx = Array.from(currentRoot.childNodes).indexOf(pill);
          let caretAfter = 0;
          if (idx >= 0) {
            for (let k = 0; k < idx; k++) {
              caretAfter += serializeNodeLength(currentRoot.childNodes[k]);
            }
          }
          pill.remove();
          const next = serializeChildNodes(currentRoot).replace(/ {2,}/g, ' ').trimStart();
          lastSerializedRef.current = next;
          pendingCaretOffsetRef.current = Math.min(caretAfter, next.length);
          savedCaretOffsetRef.current = pendingCaretOffsetRef.current;
          onChangeRef.current(next);
          currentRoot.focus();
        };
        pill.appendChild(removeBtn);

        root.appendChild(pill);
      }
    }

    // Ensure a trailing empty line stays visible and editable in contentEditable
    if (nextValue.endsWith('\n')) {
      const sentinel = document.createElement('br');
      sentinel.setAttribute('data-trailing-br', 'true');
      root.appendChild(sentinel);
    } else if (
      root.lastChild &&
      root.lastChild.nodeType === Node.ELEMENT_NODE &&
      (root.lastChild as HTMLElement).hasAttribute('data-subject-tag')
    ) {
      root.appendChild(document.createTextNode(''));
    }
  };

  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;

    const valueChanged = lastSerializedRef.current !== value;
    const labelsChanged = lastLabelsSigRef.current !== labelsSignature;
    if (!valueChanged && !labelsChanged) return;

    const wasFocused = document.activeElement === root;
    const restoreOffset =
      pendingCaretOffsetRef.current ?? (wasFocused ? savedCaretOffsetRef.current : null);

    renderDomFromValue(value, subjectLabels);
    lastSerializedRef.current = value;
    lastLabelsSigRef.current = labelsSignature;

    if (restoreOffset !== null && (wasFocused || pendingCaretOffsetRef.current !== null)) {
      setCaretAtSerializedOffset(root, restoreOffset);
      savedCaretOffsetRef.current = restoreOffset;
      pendingCaretOffsetRef.current = null;
    }
  }, [value, labelsSignature, subjectLabels]);

  useEffect(() => {
    if (!insertRequest || insertRequest.token === 0) return;
    if (insertRequest.token === lastHandledInsertTokenRef.current) return;
    lastHandledInsertTokenRef.current = insertRequest.token;

    const tag = `<Subject ${insertRequest.subjectNum}>`;
    const current = valueRef.current;
    const insertAt =
      savedCaretOffsetRef.current !== null
        ? Math.min(Math.max(0, savedCaretOffsetRef.current), current.length)
        : current.length;

    const before = current.slice(0, insertAt);
    const after = current.slice(insertAt);
    const needsLeadingSpace = before.length > 0 && !/[\s\n]$/.test(before);
    const needsTrailingSpace = after.length === 0 || !/^[\s\n.,!?;:)]/.test(after);
    const insertedChunk = `${needsLeadingSpace ? ' ' : ''}${tag}${needsTrailingSpace ? ' ' : ''}`;
    const nextValue = `${before}${insertedChunk}${after}`;
    const nextCaret = before.length + insertedChunk.length;

    pendingCaretOffsetRef.current = nextCaret;
    savedCaretOffsetRef.current = nextCaret;
    onChangeRef.current(nextValue);

    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
  }, [insertRequest]);

  const handleInput = () => {
    const root = editorRef.current;
    if (!root) return;
    const next = serializeChildNodes(root);
    const hasTypedTagInTextNode = Array.from(root.childNodes).some(
      (n) => n.nodeType === Node.TEXT_NODE && /<Subject\s+\d+>/i.test(n.textContent ?? '')
    );

    if (hasTypedTagInTextNode) {
      captureCaretOffset();
      pendingCaretOffsetRef.current = savedCaretOffsetRef.current;
      lastSerializedRef.current = '';
    } else {
      lastSerializedRef.current = next;
      captureCaretOffset();
    }

    if (next !== value) {
      onChange(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const root = editorRef.current;
    if (!root) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer)) return;

      const offset = getSerializedOffsetFromRange(root, range.startContainer, range.startOffset);
      const endOffset = getSerializedOffsetFromRange(root, range.endContainer, range.endOffset);
      const start = Math.min(offset, endOffset);
      const end = Math.max(offset, endOffset);
      const next = `${value.slice(0, start)}\n${value.slice(end)}`;
      pendingCaretOffsetRef.current = start + 1;
      savedCaretOffsetRef.current = start + 1;
      onChange(next);
      return;
    }

    if (e.key === 'Backspace') {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (!range.collapsed || !root.contains(range.startContainer)) return;

      let prevNode: ChildNode | null = null;
      if (range.startContainer === root && range.startOffset > 0) {
        prevNode = root.childNodes[range.startOffset - 1] ?? null;
      } else if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset === 0) {
        prevNode = range.startContainer.previousSibling;
      }

      if (
        prevNode &&
        prevNode.nodeType === Node.ELEMENT_NODE &&
        (prevNode as HTMLElement).hasAttribute('data-subject-tag')
      ) {
        e.preventDefault();
        const caretPos = getSerializedOffsetFromRange(root, range.startContainer, range.startOffset);
        const tagLen = ((prevNode as HTMLElement).getAttribute('data-subject-tag') || '').length;
        prevNode.remove();
        const next = serializeChildNodes(root);
        lastSerializedRef.current = next;
        const targetCaret = Math.max(0, caretPos - tagLen);
        pendingCaretOffsetRef.current = targetCaret;
        savedCaretOffsetRef.current = targetCaret;
        setCaretAtSerializedOffset(root, targetCaret);
        onChange(next);
      }
    } else if (e.key === 'Delete') {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (!range.collapsed || !root.contains(range.startContainer)) return;

      let nextNode: ChildNode | null = null;
      if (range.startContainer === root) {
        nextNode = root.childNodes[range.startOffset] ?? null;
      } else if (
        range.startContainer.nodeType === Node.TEXT_NODE &&
        range.startOffset === (range.startContainer.textContent ?? '').length
      ) {
        nextNode = range.startContainer.nextSibling;
      }

      if (
        nextNode &&
        nextNode.nodeType === Node.ELEMENT_NODE &&
        (nextNode as HTMLElement).hasAttribute('data-subject-tag')
      ) {
        e.preventDefault();
        const caretPos = getSerializedOffsetFromRange(root, range.startContainer, range.startOffset);
        nextNode.remove();
        const next = serializeChildNodes(root);
        lastSerializedRef.current = next;
        pendingCaretOffsetRef.current = caretPos;
        savedCaretOffsetRef.current = caretPos;
        setCaretAtSerializedOffset(root, caretPos);
        onChange(next);
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const root = editorRef.current;
    if (!root) return;
    const plain = e.clipboardData.getData('text/plain');
    if (!plain) return;
    e.preventDefault();

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      const next = `${value}${plain}`;
      pendingCaretOffsetRef.current = next.length;
      savedCaretOffsetRef.current = next.length;
      onChange(next);
      return;
    }

    const range = selection.getRangeAt(0);
    if (!root.contains(range.startContainer)) return;
    const startOff = getSerializedOffsetFromRange(root, range.startContainer, range.startOffset);
    const endOff = getSerializedOffsetFromRange(root, range.endContainer, range.endOffset);
    const a = Math.min(startOff, endOff);
    const b = Math.max(startOff, endOff);
    const normalizedPlain = plain.replace(/\r\n/g, '\n');
    const next = `${value.slice(0, a)}${normalizedPlain}${value.slice(b)}`;
    const nextCaret = a + normalizedPlain.length;
    pendingCaretOffsetRef.current = nextCaret;
    savedCaretOffsetRef.current = nextCaret;
    onChange(next);
  };

  return (
    <div className="relative rounded-md border border-[#2C3342] bg-[#12151B] transition-colors focus-within:border-[#E59F3D] focus-within:ring-1 focus-within:ring-[#E59F3D]">
      {!value && placeholder && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-2.5 text-sm leading-relaxed text-[#555E70]"
        >
          {placeholder}
        </div>
      )}
      <div
        id={id}
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label="Scene and action"
        contentEditable
        suppressContentEditableWarning
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onKeyUp={captureCaretOffset}
        onMouseUp={captureCaretOffset}
        onBlur={captureCaretOffset}
        onPaste={handlePaste}
        className="min-h-[108px] w-full resize-y overflow-auto px-3 py-2.5 text-sm leading-relaxed text-[#F1F3F7] focus:outline-none whitespace-pre-wrap break-words"
      />
    </div>
  );
}
