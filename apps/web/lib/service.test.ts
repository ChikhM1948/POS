import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SaleLine } from '@pos-dz/shared';
import { lineKey, signature, splitPayments, stockUsage } from './service';

const coffee: SaleLine = {
  productId:'coffee', name:{fr:'Café'}, quantity:2, unitPriceCents:10000,
  costPriceCents:2000, taxRate:0, discountCents:0, lineTotalCents:20000,
};

test('equal shares preserve every cent and payment method',()=>{
  const shares=splitPayments(10001,['cash','cib','cash']);
  assert.deepEqual(shares.map(x=>x.amountCents),[3334,3334,3333]);
  assert.equal(shares[1].method,'cib');
  assert.throws(()=>splitPayments(1,['cash','cash']));
});

test('a recipe replaces finished stock only for configured products',()=>{
  const items=stockUsage([coffee,{...coffee,productId:'water',quantity:1}],{
    coffee:[{productId:'beans',quantity:0.018},{productId:'milk',quantity:0.15}],
  });
  assert.deepEqual(items.map(x=>[x.productId,x.quantity]),[['beans',0.036],['milk',0.3],['water',1]]);
  assert.equal(stockUsage([coffee])[0].productId,'coffee');
});

test('kitchen identity survives recall but changes with modifiers, table and delivery',()=>{
  const order={mode:'1',table:1,label:'Sam'};
  const sent=signature(order,[coffee]);
  const held=JSON.parse(JSON.stringify({...order,sent,id:'A1'}));
  assert.equal(signature(held,[coffee]),sent);
  assert.notEqual(signature({...held,table:2},[coffee]),sent);
  assert.notEqual(signature({...held,service:2},[coffee]),sent);
  const special={...coffee,optionId:'extra'};
  assert.notEqual(lineKey(special),lineKey(coffee));
  assert.notEqual(signature(held,[special]),sent);
  assert.equal(signature(held,[{...coffee,discountCents:100}]),sent);
});
