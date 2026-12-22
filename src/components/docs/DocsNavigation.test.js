import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import DocsNavigation, { docsNavigation, navigationPath } from './DocsNavigation';
jest.mock('react-router-dom', () => ({
  Link: require('react').forwardRef(({to,children,...props},ref)=><a ref={ref} href={to} {...props}>{children}</a>),
}), {virtual:true});
const view = (href, pages=[]) => <DocsNavigation nodes={docsNavigation('en',pages)} currentHref={href} language="en" />;
test('four sections in order, then one contribute link', () => {
  const nodes=docsNavigation('en');
  expect(nodes.map(n=>n.id)).toEqual(['wiki-home','start','research','methods','platform','contribute']);
  expect(nodes[1].children.map(n=>n.id)).toEqual(['urban-spatial-perception','research-timeline','study-design']);
  expect(nodes[3].children[0].id).toBe('tags');
  expect(nodes[2].children.slice(1).map(n=>n.id)).toEqual(['scene-street','scene-public_space','scene-nature','scene-building','scene-indoor','scene-window_view']);
  // every scene holds at least one study and ends with the link into the template library
  for(const scene of nodes[2].children.slice(1)) {
    expect(scene.children.length).toBeGreaterThan(1);
    expect(scene.children.at(-1).href).toBe(`/templates?scene=${scene.id.replace('scene-','')}`);
  }
});
test('pages left out of the navigation and merged pages are not listed', () => {
  const hrefs=[]; const walk=list=>list.forEach(n=>n.children?walk(n.children):hrefs.push(n.href)); walk(docsNavigation('en'));
  for(const gone of ['sp-bench-human','perception-dimensions','perception-to-measurement','visual-assessment']) expect(hrefs).not.toContain(`/docs/${gone}`);
  expect(new Set(hrefs).size).toBe(hrefs.length); // no page is listed twice
});
test('direct paper entry expands its two ancestors and highlights only the leaf', () => {
  render(view('/docs/2013-salesses-collaborative'));
  expect(screen.getByRole('button',{name:'Research line'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getByRole('button',{name:'Streets'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getByRole('button',{name:'Building exteriors'})).toHaveAttribute('aria-expanded','false');
  expect(screen.getByRole('link',{name:/Salesses et al/})).toHaveAttribute('aria-current','page');
  expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
});
test('parents only toggle; opening a sibling collapses the previous branch without changing the current page', () => {
  render(view('/docs/2013-salesses-collaborative'));
  fireEvent.click(screen.getByRole('button',{name:'Start here'}));
  expect(screen.getByRole('button',{name:'Research line'})).toHaveAttribute('aria-expanded','false');
  expect(screen.getByRole('button',{name:'Start here'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getByRole('link',{name:'How to design a study'})).toHaveAttribute('href','/docs/study-design');
  expect(screen.queryByRole('link',{name:/Salesses et al/})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Start here'}));
  expect(screen.queryByRole('link',{name:'How to design a study'})).not.toBeInTheDocument();
});
test('route transitions and back-navigation reveal the correct topic and paper branches', () => {
  const page=render(view('/docs/2013-salesses-collaborative'));
  page.rerender(view('/docs/q-score'));
  expect(screen.getByRole('button',{name:'Tags & methods'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getByRole('link',{name:'Q-score: scoring comparisons'})).toHaveAttribute('aria-current','page');
  page.rerender(view('/docs/2013-salesses-collaborative'));
  expect(screen.getByRole('link',{name:/Salesses et al/})).toHaveAttribute('aria-current','page');
  expect(screen.getByRole('button',{name:'Tags & methods'})).toHaveAttribute('aria-expanded','false');
});
test('every contribution form is found under the one contribute link', () => {
  const nodes=docsNavigation('en');
  for(const href of ['/contribute','/contribute?kind=doc_new','/contribute?kind=news','/contribute?kind=doc_edit']) {
    expect(navigationPath(nodes,href).map(n=>n.id)).toEqual(['contribute']);
  }
  render(view('/contribute?kind=news'));
  expect(screen.getByRole('link',{name:'Contribute'})).toHaveAttribute('aria-current','page');
});
test('a community page arriving after route entry expands its branch', () => {
  const page=render(view('/docs/community-example'));
  page.rerender(view('/docs/community-example',[{page_key:'community-example',title:'Community guide'}]));
  expect(screen.getByRole('button',{name:'Community docs'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getByRole('link',{name:'Community guide'})).toHaveAttribute('aria-current','page');
});
