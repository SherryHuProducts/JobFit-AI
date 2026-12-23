// CI only. Input is deliberately fixed and fictional. No customer or CLI inputs.
import {mkdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {tailor,renderVerified} from './resume.mjs'
import {sample} from './fixture.mjs'

const snapshot=structuredClone(sample)
snapshot.skills.push('Budget planning','Variance analysis','Financial modeling','Power BI')
snapshot.roles[0].bullets.push(
  'Built a monthly budget review for 8 cost centers and documented variance drivers for department managers.',
  'Reconciled invoice and purchasing data in Excel before each close, reducing unresolved exceptions from 32 to 11 per month.')
snapshot.roles.push({
  title:'Financial Planning Associate',employer:'Fictional Supply Co.',dates:'2019 - 2022',
  bullets:[
    'Updated a rolling 12-month cash flow model with weekly input from purchasing and operations.',
    'Created a Power BI dashboard to show inventory aging and supplier lead times across 3 warehouses.',
    'Partnered with operations managers to explain changes in labor and shipping costs during quarterly planning.'
  ]
})
await mkdir('fictional-output',{recursive:true})
for(const [name,s] of [['letter',snapshot],['extended',{...snapshot,roles:[
  ...snapshot.roles,...Array.from({length:6},(_,i)=>({
    title:'Reporting Analyst',employer:'Example Company '+(i+1),dates:(2018-i)+' - '+(2019-i),
    bullets:['Prepared monthly financial reports for business unit '+(i+1)+'.',
      'Reviewed cost allocations across '+(i+2)+' planning groups and explained discrepancies in the annual forecast.']
  }))
]}]]){
  const {bytes,pages}=await renderVerified(tmpdir(),await tailor(s))
  if(pages!==(name==='letter'?1:2)) throw Error('Unexpected sample length')
  await writeFile('fictional-output/'+name+'.pdf',bytes)
}
