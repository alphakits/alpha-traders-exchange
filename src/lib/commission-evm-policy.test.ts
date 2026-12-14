// @vitest-environment node
import { expect, it } from "vitest";
import type { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { readEvmCheckoutPolicy } from "./commission-evm-policy";
it("uses the earliest active database time and requires all three real trigger categories",async()=>{
 const db=new PGlite();const pool=db as unknown as Pick<Pool,"query">;
 try{
  await db.exec("CREATE SCHEMA alpha_exchange");
  expect(await readEvmCheckoutPolicy(pool)).toEqual({active:false,networks:[]});
  await db.exec(`CREATE TABLE alpha_exchange.commission_evm_rail_policy(network text,chain_id int,enabled_at timestamptz);
    CREATE TABLE alpha_exchange.commission_recipient_policy(singleton boolean,retired_at timestamptz);
    CREATE TABLE alpha_exchange.commission_evm_scan_progress(id int);CREATE TABLE alpha_exchange.commission_evm_receipt_claims(id int);
    CREATE TABLE alpha_exchange.commissions(id int); CREATE TABLE alpha_exchange.audit_logs(id int);
    CREATE FUNCTION alpha_exchange.fixture_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW;END $$;
    CREATE TRIGGER protect_evm_fee_cohort BEFORE INSERT ON alpha_exchange.commissions FOR EACH ROW EXECUTE FUNCTION alpha_exchange.fixture_guard();
    CREATE CONSTRAINT TRIGGER check_evm_fee_settlement AFTER INSERT ON alpha_exchange.commissions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alpha_exchange.fixture_guard();
    CREATE TRIGGER persist_evm_commission_claim AFTER INSERT ON alpha_exchange.audit_logs FOR EACH ROW EXECUTE FUNCTION alpha_exchange.fixture_guard();
    INSERT INTO alpha_exchange.commission_recipient_policy VALUES(true,now()-interval '1 hour');
    INSERT INTO alpha_exchange.commission_evm_rail_policy VALUES('ERC20',1,NULL),('BEP20',56,now()-interval '10 minutes')`);
  expect(await readEvmCheckoutPolicy(pool)).toEqual({active:true,networks:["BEP20"]});
  expect(await readEvmCheckoutPolicy(pool,new Date(Date.now()-20*60000).toISOString())).toEqual({active:false,networks:[]});
  await db.exec("ALTER TABLE alpha_exchange.audit_logs DISABLE TRIGGER persist_evm_commission_claim");
  expect(await readEvmCheckoutPolicy(pool)).toEqual({active:false,networks:[]});
 }finally{await db.close()}
},30000);
