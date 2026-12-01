import { expect, test, type Page } from '@playwright/test';

const owner = '10000000-0000-4000-8000-000000000077';
const blank = { owner_id:owner,version:1,context_version:1,timezone:'UTC',planning_gap_minutes:10,goals:[],responsibilities:[] };
async function signedIn(page: Page) {
  // Browser-only fixture. Real ownership/persistence is tested against PostgreSQL separately.
  await page.addInitScript(({ owner }) => {
    if (sessionStorage.getItem('dc007-fixture-initialized')) return;
    sessionStorage.setItem('dc007-fixture-initialized','true');
    const token = btoa(JSON.stringify({alg:'HS256',typ:'JWT'}))+'.'+btoa(JSON.stringify({sub:owner,exp:Math.floor(Date.now()/1000)+3600}))+'.test-signature';
    sessionStorage.setItem('planpal.auth',JSON.stringify({access_token:token,refresh_token:'browser-test-refresh',token_type:'bearer',
      expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:owner,email:'profile@example.test',aud:'authenticated',role:'authenticated'}}));
  }, { owner });
  await page.route('https://dc007-auth.example.test/**',route => route.fulfill({status:200,contentType:'application/json',body:'{}'}));
}
test('saves profile fields in the shell and reloads persisted form data', async ({ page }) => {
  let profile: Record<string, unknown> = structuredClone(blank);
  await signedIn(page);
  await page.route('**/api/v1/me',async route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body.expected_version).toBe(profile.version);
      const {expected_version, ...fields} = body;
      profile = {...profile,...fields,version:Number(expected_version)+1};
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(profile)});
  });
  await page.goto('/account');
  await page.getByLabel('Time zone',{exact:true}).fill('Europe/Istanbul');
  await page.getByLabel('Gap between tasks in minutes').fill('20');
  await page.getByRole('button',{name:'Add goal',exact:true}).click();
  await page.getByLabel('goal 1',{exact:true}).fill('Study calculus');
  await page.getByRole('button',{name:'Add responsibility',exact:true}).click();
  await page.getByLabel('responsibility 1',{exact:true}).fill('Family');
  const feedback = page.locator('.profile-feedback').getByRole('status');
  await expect(feedback).toBeAttached();
  await expect(page.getByRole('button',{name:'Remove goal 1',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add goal',exact:true}).click();
  await page.getByRole('button',{name:'Remove goal 2',exact:true}).click();
  const gap = page.getByLabel('Gap between tasks in minutes');
  await gap.fill('');
  await page.getByRole('button',{name:'Save planning profile',exact:true}).click();
  await expect(gap).toHaveValue('');
  expect(profile.version).toBe(1);
  await gap.fill('20');
  await page.getByRole('button',{name:'Save planning profile',exact:true}).click();
  await expect(feedback).toHaveText('Planning profile saved.');
  await page.reload();
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveValue('Study calculus');
  await expect(page.getByLabel('responsibility 1',{exact:true})).toHaveValue('Family');
  await expect(page.getByLabel('Time zone',{exact:true})).toHaveValue('Europe/Istanbul');
  for (const width of [390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({path:'test-results/profile-'+width+'.png',fullPage:true});
  }
  await page.goto('/settings');
  await page.getByRole('radio',{name:'Dark',exact:true}).check();
  await page.goto('/account');
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveValue('Study calculus');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.screenshot({path:'test-results/profile-dark.png',fullPage:true});
});
test('skipping onboarding preserves previously saved context', async ({ page }) => {
  await signedIn(page);
  let skipped = false;
  let profile = {
    ...blank,
    goals: [{id:owner,title:'Saved goal',description:null,active:true}],
    responsibilities: [{id:owner,title:'Saved responsibility',description:null,active:true}],
  };
  await page.route('**/api/v1/me',async route=>{
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body).not.toHaveProperty('goals');
      expect(body).not.toHaveProperty('responsibilities');
      profile = {...profile,...body};
      skipped = true;
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(profile)});
  });
  await page.goto('/onboarding');
  await expect(page.getByRole('main').getByRole('heading',{name:'Set up your planning profile'})).toBeVisible();
  await page.getByLabel('goal 1',{exact:true}).fill('Unsaved goal');
  await page.getByRole('button',{name:'Skip goals and responsibilities'}).click();
  await expect(page).toHaveURL(/\/today$/);
  expect(skipped).toBe(true);
  await page.goto('/account');
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveValue('Saved goal');
  await expect(page.getByLabel('responsibility 1',{exact:true})).toHaveValue('Saved responsibility');
});
test('preserves unsaved input on conflict and reloads only on request',async ({page})=>{
  await signedIn(page);
  await page.route('**/api/v1/me',route=>route.fulfill({
    status:route.request().method()==='PATCH'?409:200,contentType:'application/json',
    body:JSON.stringify(route.request().method()==='PATCH'?{error:{code:'VERSION_CONFLICT'}}:blank),
  }));
  await page.goto('/account');
  await page.getByLabel('Time zone',{exact:true}).fill('Europe/Istanbul');
  await page.getByRole('button',{name:'Save planning profile',exact:true}).click();
  await expect(page.getByText('Could not save.',{exact:false})).toBeVisible();
  await expect(page.getByLabel('Time zone',{exact:true})).toHaveValue('Europe/Istanbul');
  await page.getByRole('button',{name:'Reload saved profile'}).click();
  await expect(page.getByLabel('Time zone',{exact:true})).toHaveValue('UTC');
});

test('clears private profile on logout and restores it after sign-in', async ({page}) => {
  await signedIn(page);
  const user = {id:owner,email:'profile@example.test',aud:'authenticated',role:'authenticated'};
  const fakeAccess = Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url')+'.'+
    Buffer.from(JSON.stringify({sub:owner,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.test-signature';
  await page.route('https://dc007-auth.example.test/auth/v1/token**',route=>route.fulfill({
    status:200,contentType:'application/json',body:JSON.stringify({
      access_token:fakeAccess,refresh_token:'browser-test-refresh',token_type:'bearer',expires_in:3600,user,
    }),
  }));
  await page.route('**/api/v1/identity/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({owner_id:owner,session_id:owner})}));
  await page.route('**/api/v1/me',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
    ...blank,goals:[{id:owner,title:'Private saved goal',description:null,active:true}],
  })}));
  await page.goto('/account');
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveValue('Private saved goal');
  await page.goto('/sign-in');
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.goto('/account');
  await expect(page.getByRole('link',{name:'Sign in',exact:true})).toBeVisible();
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveCount(0);
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('profile@example.test');
  await page.getByLabel('Password',{exact:true}).fill('browser-test-password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'You’re signed in'})).toBeVisible();
  await page.goto('/account');
  await expect(page.getByLabel('goal 1',{exact:true})).toHaveValue('Private saved goal');
});
