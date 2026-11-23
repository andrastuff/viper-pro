import fs from 'node:fs';
import path from 'node:path';
import { parseSource, functionMetrics, lintDiagnostics } from './lib/ast.mjs';
const issues=[];
function inspect(folder){
 for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
  const file=path.join(folder,entry.name);
  if(entry.isDirectory()&&!['node_modules','__pycache__','.venv','.git'].includes(entry.name)) inspect(file);
  else if(file.endsWith('.ts')){
   const text=fs.readFileSync(file,'utf8');const source=parseSource(file,text);
   if(text.trimEnd().split(/\r?\n/).length>300) issues.push(`${file}: exceeds 300 lines`);
   for(const metric of functionMetrics(source)) if(metric.lines>60||metric.complexity>10) issues.push(`${file}:${metric.line} ${metric.name}: ${metric.lines} lines, complexity ${metric.complexity}`);
   for(const issue of lintDiagnostics(source)) issues.push(`${file}: ${issue.message}`);
  }
  else if(/\.(py|mjs|cjs)$/.test(file)&&fs.readFileSync(file,'utf8').trimEnd().split(/\r?\n/).length>300)issues.push(`${file}: exceeds 300 lines`);
 }
}
inspect('src');inspect('skills');for(const issue of issues) console.error(issue);
console.log(`Source checks: ${issues.length} violations`);process.exitCode=issues.length?1:0;
