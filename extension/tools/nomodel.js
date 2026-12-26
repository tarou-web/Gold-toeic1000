global.self = global;
const { evaluate } = require("./sim.js");
const r = evaluate({}); const e=r.errs.map(x=>x.e),P=(f)=>(e.filter(f).length/e.length*100).toFixed(1);
console.log("no ML", r.n, "ok",P(x=>Math.abs(x)<=.15),"early",P(x=>x<-.15),"vearly",P(x=>x<-.25),"late",P(x=>x>.15));
