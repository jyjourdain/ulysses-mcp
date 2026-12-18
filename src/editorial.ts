import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";

type Args = Record<string, unknown>;
type Call = (action:string, params:Record<string,string>)=>Promise<string>;
type Sheet = {identifier:string; title?:string; text:string; changeToken:string; isMaterial?:boolean};
const schema=(name:string, description:string, fields:string[], optional:Args={})=>({
  name:"ulysses_"+name, description,
  inputSchema:{type:"object" as const, additionalProperties:false, required:fields,
    properties:{...Object.fromEntries(fields.map(k=>[k,{type:"string", minLength:1}])),...optional}}
});
const includeMaterial={includeMaterial:{type:"boolean",default:false}};
const editOptions={mode:{type:"string",enum:["preview","revision","focused"],default:"preview"}};
export const editorialTools=[
  schema("export_markdown","Export direct sheets of one group in order, preserving Markdown. Returns local path. Excludes material by default.",["group"],includeMaterial),
  schema("search_text","Literal case-insensitive search in direct sheets of a group. Returns extracts and change tokens.",["group","query"],includeMaterial),
  ...["replace_text","insert_after","replace_paragraph","update_link","update_sheet"].map(op=>
    schema(op,"Edit one sheet. Preview by default. revision creates a new sheet in targetGroup. focused requires opt-in and exact plain text in the active Ulysses editor. For links use exact destination URLs. Supply changeToken from read_sheet.",
      ["id","changeToken",...(op==="update_sheet"?[]:["match"]),"text"],{...editOptions,targetGroup:{type:"string"}}))
];

function required(args:Args,key:string){
  const v=args[key];
  if(typeof v!=="string"||!v.length)throw Error("Missing "+key);
  return v;
}
export function edit(op:string,source:string,args:Args){
  const text=required(args,"text");
  if(op==="update_sheet")return text;
  const match=required(args,"match");
  let needle=match, replacement=text;
  if(op==="update_link"){
    if(!/^https?:\/\/[^\s()<>]+$/.test(text))throw Error("Expected an HTTP(S) destination");
    new URL(text);
    needle="]("+match+")";
    replacement="]("+text+")";
  }
  const i=source.indexOf(needle);
  if(i<0||source.lastIndexOf(needle)!==i)throw Error("Expected exactly one match");
  if(op==="replace_paragraph"&&
      ((i&&!source.slice(0,i).endsWith("\n\n"))||
      (source.slice(i+needle.length).trim()&&!source.slice(i+needle.length).startsWith("\n\n"))||
      match.includes("\n\n")))throw Error("Expected a complete paragraph");
  return source.slice(0,i)+(op==="insert_after"?needle:"")+replacement+source.slice(i+needle.length);
}

export async function editorial(name:string,args:Args,call:Call,focused:(from:string,to:string)=>Promise<void>){
  async function get(action:string,params:Record<string,string>,key:string){
    const value=JSON.parse(await call(action,params))[key];
    return typeof value==="string"?JSON.parse(value):value;
  }
  async function read(id:string):Promise<Sheet>{
    const sheet=await get("read-sheet",{id,text:"YES"},"sheet");
    if(sheet?.identifier!==id||typeof sheet.text!=="string"||!sheet.changeToken)throw Error("Incomplete sheet");
    return sheet;
  }
  if(name==="ulysses_export_markdown"||name==="ulysses_search_text"){
    const group=required(args,"group");
    const list=async()=>{
      const item=await get("get-item",{id:group,recursive:"NO"},"item");
      if(item?.identifier!==group||!Array.isArray(item.sheets))throw Error("Invalid group");
      return (item.sheets as Sheet[]).filter(s=>!s.isMaterial||args.includeMaterial===true);
    };
    const entries=await list();
    const search=name==="ulysses_search_text";
    const query=search?required(args,"query").toLowerCase():"";
    const results=[],parts=[];
    for(const entry of entries){
      const sheet=await read(entry.identifier);
      if(entry.changeToken!==sheet.changeToken)throw Error("Group changed during read");
      if(search){
        const i=sheet.text.toLowerCase().indexOf(query);
        if(i>=0)results.push({id:sheet.identifier,title:sheet.title,changeToken:sheet.changeToken,
          excerpt:sheet.text.slice(Math.max(0,i-60),i+query.length+60)});
      }else parts.push(sheet.text.replace(/\n+$/,""));
    }
    if(search)return results;
    if(!parts.length)throw Error("No sheets to export");
    const version=(rows:Sheet[])=>JSON.stringify(rows.map(s=>[s.identifier,s.changeToken]));
    if(version(entries)!==version(await list()))throw Error("Group changed during export");
    const dir=process.env.ULYSSES_EXPORT_DIR||join(homedir(),"Documents","Ulysses Exports");
    await mkdir(dir,{recursive:true,mode:0o700});
    const path=join(dir,"ulysses-"+randomUUID()+".md");
    await writeFile(path,parts.join("\n\n")+"\n",{flag:"wx",mode:0o600});
    return {path,count:parts.length};
  }
  const id=required(args,"id"), original=await read(id);
  if(original.changeToken!==required(args,"changeToken"))throw Error("Stale changeToken. Read again.");
  const text=edit(name.slice("ulysses_".length),original.text,args);
  if(original.text===text)throw Error("No changes");
  if(args.mode===undefined||args.mode==="preview")return {id,text,changeToken:original.changeToken};
  if(args.mode==="revision"){
    const group=required(args,"targetGroup");
    const response=JSON.parse(await call("new-sheet",{text,group,format:"markdown",material:original.isMaterial?"YES":"NO"}));
    if(!response.targetId)throw Error("Creation unconfirmed. Inspect group before retrying.");
    const revision=await read(response.targetId);
    return {id:revision.identifier,source:id,verified:revision.text.trimEnd()===text.trimEnd(),changeToken:revision.changeToken};
  }
  if(args.mode!=="focused"||process.env.ULYSSES_ENABLE_AX!=="1")throw Error("Focused editing disabled");
  if(/[\uFFFC*#_<>\x60~\[\]{}]/u.test(original.text+text))throw Error("Use revision for markup");
  if((await read(id)).changeToken!==original.changeToken)throw Error("Concurrent change");
  await focused(original.text,text);
  const updated=await read(id);
  if(updated.text!==text)throw Error("Edit not verified. Inspect active sheet before retrying.");
  return {id,verified:true,changeToken:updated.changeToken};
}
