import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ProductReviews, MyReviews, Rating } from '../src/features/reviews';
import { ProductCard } from '../src/features/products/components/catalog/ProductCard';
import { ReviewSummary } from '../src/features/reviews/components/ReviewSummary';

let items, eligible, signedIn, failure, writes, reads, client;
const product = { id: 'product', name: 'Everyday cup', category: { name: 'Home' }, priceMinor: 12900, inStock: true };
const review = { id: 'review', productId: 'product', productName: 'Everyday cup', rating: 4, title: 'Good cup', body: 'Comfortable to hold and easy to clean.', author: 'Alex S.', createdAt: '2026-12-03T12:00:00Z' };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  items=[]; eligible=true; signedIn=true; failure=false; writes=[]; reads=[];
  client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
  vi.stubGlobal('fetch', vi.fn(async (url, options={}) => {
    reads.push(url);
    if(url==='/api/auth/me') return response({user:signedIn?{id:'buyer'}:null});
    if(url==='/api/auth/csrf') return response({csrfToken:'csrf'});
    if(options.method && options.method !== 'GET') {
      expect(options.headers['X-CSRF-Token']).toBe('csrf');
      writes.push({url,...options});
      if(failure) return response({message:'Please try again.'},503);
      if(options.method==='DELETE') items=[];
      else if(url.startsWith('/api/admin/')) items=items.map((r)=>({...r,...JSON.parse(options.body)}));
      else items=[{...review,...JSON.parse(options.body)}];
      return response({id:'review',productId:'product'});
    }
    if(url.endsWith('/eligibility')) return response({eligible,review:items[0]||null});
    const pagination={page:1,total:items.length,totalPages:items.length?1:0};
    if(url.startsWith('/api/products/product/reviews')) return response({items:items.filter((r)=>!r.hidden),summary:{count:items.filter((r)=>!r.hidden).length,average:items[0]?.rating||null},pagination});
    if(url.startsWith('/api/reviews/mine')||url.startsWith('/api/admin/reviews')) return response({items,pagination});
    throw new Error(`Unexpected ${url}`);
  }));
});
afterEach(()=>{client.clear();vi.unstubAllGlobals();});
function show(element, entry = '/') { return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}>{element}</MemoryRouter></QueryClientProvider>); }

test('a review link from order history opens the eligible form directly', async () => {
  show(<ProductReviews product={product}/>, '/products/product?review=write#reviews');
  expect(await screen.findByRole('dialog', { name: 'Write a review' })).toBeVisible();
  expect(writes).toHaveLength(0);
});

test('verified buyer publishes a review and the public list and rating update',async()=>{
  show(<ProductReviews product={product}/>);
  await userEvent.click(await screen.findByRole('button',{name:'Write a review'}));
  const dialog=screen.getByRole('dialog',{name:'Write a review'});
  await userEvent.click(within(dialog).getByRole('radio',{name:'5 stars'}));
  await userEvent.type(within(dialog).getByLabelText('Your review'),'A solid everyday cup, just the right size.');
  await userEvent.click(within(dialog).getByRole('button',{name:'Publish review'}));
  expect(await screen.findByText('A solid everyday cup, just the right size.')).toBeVisible();
  expect(await screen.findByRole('button',{name:'Edit your review'})).toBeVisible();
  expect(screen.getByText('Verified purchase')).toBeVisible();
  expect(screen.getAllByText('5.0')).toHaveLength(2);
  expect(JSON.parse(writes[0].body)).toEqual({rating:5,title:'',body:'A solid everyday cup, just the right size.'});
});
test('ineligible and guest shoppers cannot open a review form',async()=>{
  eligible=false;
  const view=show(<ProductReviews product={product}/>);
  expect(await screen.findByText('You can write a review after your purchase is delivered.')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Write a review'})).not.toBeInTheDocument();
  view.unmount();client.clear();signedIn=false;
  show(<ProductReviews product={product}/>);
  expect(await screen.findByRole('link',{name:'Sign in to review a purchase'})).toHaveAttribute('href','/login');
  expect(writes).toHaveLength(0);
});
test('failed submission retains the draft and allows retry',async()=>{
  failure=true;show(<ProductReviews product={product}/>);
  await userEvent.click(await screen.findByRole('button',{name:'Write a review'}));
  const dialog=screen.getByRole('dialog',{name:'Write a review'});
  await userEvent.click(within(dialog).getByRole('radio',{name:'4 stars'}));
  await userEvent.type(within(dialog).getByLabelText('Your review'),review.body);
  await userEvent.click(within(dialog).getByRole('button',{name:'Publish review'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Please try again.');
  expect(within(dialog).getByLabelText('Your review')).toHaveValue(review.body);
  failure=false;await userEvent.click(within(dialog).getByRole('button',{name:'Publish review'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(writes).toHaveLength(2);
});
test('My reviews supports editing, product links and confirmed deletion',async()=>{
  items=[review];show(<MyReviews/>);
  expect(await screen.findByRole('link',{name:'Everyday cup'})).toHaveAttribute('href','/products/product#reviews');
  expect(screen.getByRole('heading', { level: 2, name: 'Everyday cup' })).toBeVisible();
  expect(screen.queryByText('Alex S.')).not.toBeInTheDocument();
  expect(screen.getByText('Published')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Edit review' })).not.toHaveClass('text-button');
  await userEvent.click(screen.getByRole('button',{name:'Edit review'}));
  const dialog=screen.getByRole('dialog',{name:'Edit your review'});
  await userEvent.clear(within(dialog).getByLabelText('Your review'));
  await userEvent.type(within(dialog).getByLabelText('Your review'),'Updated after a few weeks of use.');
  await userEvent.click(within(dialog).getByRole('button',{name:'Save changes'}));
  expect(await screen.findByText('Updated after a few weeks of use.')).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Delete review'}));
  let deletion=screen.getByRole('dialog',{name:'Delete your review'});
  await userEvent.click(within(deletion).getByRole('button',{name:'Cancel'}));
  expect(writes).toHaveLength(1);
  await userEvent.click(screen.getByRole('button',{name:'Delete review'}));
  deletion=screen.getByRole('dialog',{name:'Delete your review'});
  await userEvent.click(within(deletion).getByRole('button',{name:'Delete review'}));
  expect(await screen.findByRole('heading',{name:'You haven’t written any reviews yet'})).toBeVisible();
  expect(writes.map((w)=>w.method)).toEqual(['PATCH','DELETE']);
});
test('admin moderation requires a reason and displays hidden status',async()=>{
  items=[review];show(<MyReviews admin/>);
  await userEvent.click(await screen.findByRole('button',{name:'Hide review'}));
  const dialog=screen.getByRole('dialog',{name:'Moderate review'});
  await userEvent.type(within(dialog).getByLabelText('Reason'),'Contains personal information');
  await userEvent.click(within(dialog).getByRole('button',{name:'Save moderation'}));
  expect(await screen.findByRole('button',{name:'Restore review'})).toBeVisible();
});
test('catalog cards display real rating summaries and empty ratings honestly',()=>{
  const view=show(<ProductCard product={{...product,reviewSummary:{count:12,average:4.3}}}/>);
  expect(screen.getByText('4.3')).toBeVisible();expect(screen.getByText('(12)')).toBeVisible();
  view.unmount();show(<Rating summary={{count:0,average:null}}/>);
  expect(screen.getByText('No reviews yet')).toBeVisible();
});

test('empty reviews show one message, no sort control and an adjacent eligible action', async () => {
  show(<ProductReviews product={product} />);
  const action = await screen.findByRole('button', { name: 'Write a review' });
  const empty = screen.getByRole('heading', { name: 'No reviews yet' }).closest('.reviews-empty-card');
  expect(within(empty).getByRole('button', { name: 'Write a review' })).toBe(action);
  expect(screen.getAllByText('No reviews yet')).toHaveLength(1);
  expect(screen.queryByRole('combobox', { name: 'Sort by' })).not.toBeInTheDocument();
  expect(screen.queryByText('0 reviews')).not.toBeInTheDocument();
});

test('populated reviews show a summary, accessible breakdown and reviewer identity', async () => {
  items = [review];
  show(<ProductReviews product={product} />);
  expect(await screen.findByRole('heading', { name: 'Good cup' })).toBeVisible();
  expect(screen.getByText('AS')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.getByText('Alex S.')).toBeVisible();
  expect(screen.getByText('Verified purchase')).toHaveClass('review-verified');
  expect(screen.getByText('3 Dec 2026')).toHaveAttribute('dateTime', review.createdAt);
  expect(screen.getAllByRole('img', { name: 'Rated 4 out of 5' }).length).toBeGreaterThan(0);
  expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeVisible();
  expect(screen.getByRole('meter', { name: '4 stars: 1 review' })).toHaveAttribute('value', '1');
  expect(screen.getByRole('meter', { name: '5 stars: 0 reviews' })).toHaveAttribute('value', '0');
});

test('a paginated rating breakdown is labelled as page data rather than product totals', () => {
  show(<ReviewSummary summary={{ average: 4.6, count: 12 }} reviews={[review]} />);
  expect(screen.getByRole('list', { name: 'Ratings on this page' })).toBeVisible();
  expect(screen.getByRole('meter', { name: '4 stars: 1 review' })).toHaveAttribute('max', '1');
});
