// Fields that belong together, to add at once instead of one by one.

import type { Field } from './types';

export interface FieldSet {
  id: string;
  title: string;
  about: string;
  fields: Field[];
}

export const FIELD_SETS: FieldSet[] = [
  {
    id: 'seo', title: 'Search engines', about: 'What a search engine shows, and whether it may.',
    fields: [
      { title: 'Description', name: 'description', type: 'string', description: 'One or two sentences, shown under the title in a search engine.' },
      { title: 'Keywords', name: 'keywords', type: 'list' },
      { title: 'Hide from search engines', name: 'noindex', type: 'boolean' },
    ],
  },
  {
    id: 'cover', title: 'Cover picture', about: 'A picture for the top of the page and for when it is shared.',
    fields: [
      { title: 'Cover', name: 'cover', type: 'image', isPreviewImage: true, imageSize: { width: 1200, height: 630 } },
      { title: 'Description of the cover', name: 'coverAlt', type: 'string', single: true, description: 'For people who can’t see the picture.' },
    ],
  },
  {
    id: 'publishing', title: 'Publishing', about: 'When it goes online, when it changed and whether it is a draft.',
    fields: [
      { title: 'Published on', name: 'date', type: 'datetime', default: '{{now}}', isPublishDate: true },
      { title: 'Last changed', name: 'lastmod', type: 'datetime', isModifiedDate: true },
      { title: 'Draft', name: 'draft', type: 'draft' },
    ],
  },
  {
    id: 'author', title: 'Author', about: 'Who wrote it, with a picture and a link.',
    fields: [{
      title: 'Author', name: 'author', type: 'fields', fields: [
        { title: 'Name', name: 'name', type: 'string', single: true },
        { title: 'Picture', name: 'image', type: 'image' },
        { title: 'Link', name: 'url', type: 'string', single: true, format: 'url' },
      ],
    }],
  },
  {
    id: 'event', title: 'Event', about: 'When and where something is.',
    fields: [
      { title: 'Starts', name: 'startDate', type: 'datetime' },
      { title: 'Ends', name: 'endDate', type: 'datetime' },
      { title: 'Place', name: 'location', type: 'string', single: true },
      { title: 'Tickets', name: 'tickets', type: 'string', single: true, description: 'A link to where people sign up.', format: 'url' },
    ],
  },
  {
    id: 'links', title: 'Links', about: 'A list of links, each with its own words.',
    fields: [{
      title: 'Links', name: 'links', type: 'block', fields: [
        { title: 'Text', name: 'title', type: 'string', single: true, required: true },
        { title: 'Address', name: 'url', type: 'string', single: true, format: 'url', required: true },
      ],
    }],
  },
  {
    id: 'faq', title: 'Questions and answers', about: 'A list of questions, each with its answer.',
    fields: [{
      title: 'Questions', name: 'faq', type: 'block', fields: [
        { title: 'Question', name: 'question', type: 'string', single: true, required: true },
        { title: 'Answer', name: 'answer', type: 'string', wysiwyg: 'markdown', required: true },
      ],
    }],
  },
];

const ROLES = ['isPublishDate', 'isModifiedDate', 'isPreviewImage'] as const;

/** The fields of a set that are not there yet. A page has only one publishing date, so a field
 *  does not claim to be that when another one is. */
export const newInSet = (set: FieldSet, current: Field[]): Field[] =>
  set.fields
    .filter((f) => !current.some((c) => c.name === f.name) && !(f.type === 'draft' && current.some((c) => c.type === 'draft')))
    .filter((f) => !ROLES.some((r) => f[r] && r !== 'isPreviewImage' && current.some((c) => c[r])))
    .map((f) => (f.isPreviewImage && current.some((c) => c.isPreviewImage) ? { ...f, isPreviewImage: undefined } : f));

/** A copy of a field with a name that is still free. */
export function copyOf(field: Field, siblings: Field[]): Field {
  const names = siblings.map((s) => s.name);
  if (!names.includes(field.name)) {
    return field;
  }
  const base = field.name.replace(/\d+$/, '') || field.name;
  let n = 2;
  while (names.includes(`${base}${n}`)) {
    n++;
  }
  // Which date or picture is the one of the page stays with the first.
  const { isPublishDate: _p, isModifiedDate: _m, isPreviewImage: _i, ...rest } = field;
  return { ...rest, name: `${base}${n}`, ...(field.title ? { title: `${field.title.replace(/ \d+$/, '')} ${n}` } : {}) };
}
