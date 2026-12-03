import { Mark } from '@tiptap/core';
import { normalizeFontFamily, normalizeFontSize, typographyStyle } from '@/lib/studies/typography';

/** Safe text-level typography; no arbitrary CSS is stored in the document. */
export const ReportTypography = Mark.create({
  name: 'textStyle',
  addAttributes: () => ({
    fontFamily: { default: null, rendered: false, parseHTML: element => normalizeFontFamily(element.style.fontFamily) ?? null },
    fontSize: { default: null, rendered: false, parseHTML: element => normalizeFontSize(element.style.fontSize) ?? null },
  }),
  parseHTML: () => [{
    tag: 'span[style]',
    getAttrs: element => normalizeFontFamily(element.style.fontFamily) || normalizeFontSize(element.style.fontSize) ? {} : false,
  }],
  renderHTML: ({ mark }) => ['span', { style: typographyStyle(mark.attrs) }, 0],
  // Portable Markdown keeps wording; the rich JSON archive retains typography.
  renderMarkdown: (node, helpers) => helpers.renderChildren(node),
});
