/** QBO unit rates can carry fractional cents. Multiply first and round only
 * the extended amount. Decimal strings avoid e.g. 1.005 becoming 100 cents. */
export function costCents(rate:unknown,quantity:unknown=1):number|null{
 const parts=[rate,quantity].map(value=>{
   if(typeof value!=="string"&&typeof value!=="number")return null;
   const text=String(value).trim();
   if(text.length>40||!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(text))return null;
   const [whole,decimals=""]=text.split(".");
   return {value:BigInt(whole+decimals),scale:decimals.length};
 });
 const [a,b]=parts;
 if(!a||!b)return null;
 const product=a.value*b.value*BigInt(100);
 const divisor=BigInt(10)**BigInt(a.scale+b.scale);
 const total=(product+(product<BigInt(0)?-divisor:divisor)/BigInt(2))/divisor;
 return Number.isSafeInteger(Number(total))?Number(total):null;
}
