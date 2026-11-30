'use strict';
module.exports=e=>e.RAILWAY_PROJECT_ID==='c3c9e98d-d371-40f8-91f0-63c9e7d0a262'
 && e.RAILWAY_ENVIRONMENT_ID==='c8e5aa0e-4dc1-4149-9926-770e502c4f98'
 && e.RAILWAY_SERVICE_ID==='e995e76b-b2fe-48ff-a7c8-a96b49cc6709'
 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(e.RAILWAY_DEPLOYMENT_ID||'')
 && e.NODE_ENV==='production' && e.ALPHA_DEPLOYMENT_ENV==='production' && !e.VERCEL
 && e.ALPHA_E2E_TEST_SUPPORT!=='1' && e.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY!=='1'
 && e.NEXT_PUBLIC_SITE_URL==='https://www.alphatraders.co.il'
 && e.NEXT_PUBLIC_SUPABASE_URL==='https://pihtougaocftqvcfcdhj.supabase.co'
 && Date.now()<=Date.parse('2026-11-27T04:00:00Z');
