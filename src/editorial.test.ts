import {describe,it,expect} from "@jest/globals";
import {edit,editorial} from "./editorial.js";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

const source="Bonjour 👋\n\n**Une idée**\n\n[Vidéo](https://example.org/a)";
const args={id:"a",changeToken:"1",match:"idée",text:"expérience"};
const sheets=[
  {identifier:"a",text:source,changeToken:"1"},
  {identifier:"notes",isMaterial:true,text:"confidentiel",changeToken:"2"},
  {identifier:"b",text:"À bientôt !",changeToken:"3"}
];
function mock(){
  const created: string[]=[];
  async function call(action:string,p:Record<string,string>){
    if(action==="get-item")return JSON.stringify({item:JSON.stringify({identifier:"group",sheets})});
    if(action==="new-sheet"){
      created.push(p.text);
      return JSON.stringify({targetId:"new"});
    }
    if(action!=="read-sheet")throw Error("unexpected operation");
    const sheet=p.id==="new"?{identifier:"new",text:created[0],changeToken:"4"}:sheets.find(s=>s.identifier===p.id);
    return JSON.stringify({sheet:JSON.stringify(sheet)});
  }
  return {created,call};
}
const deny=async()=>{throw Error("Unexpected native edit")};
describe("Editorial tools",()=>{
  it("previews without writing, retains markup and emoji",async()=>{
    const {call,created}=mock();
    expect(await editorial("ulysses_replace_text",args,call,deny)).toMatchObject({text:source.replace("idée","expérience")});
    expect(created).toHaveLength(0);
  });
  it("refuses stale versions before creating a revision",async()=>{
    const {call,created}=mock();
    await expect(editorial("ulysses_update_sheet",{...args,mode:"revision",changeToken:"0"},call,deny)).rejects.toThrow("Stale");
    expect(created).toHaveLength(0);
  });
  it("checks the actual result of a revision",async()=>{
    const {call,created}=mock();
    const result=await editorial("ulysses_replace_text",{...args,mode:"revision",targetGroup:"group"},call,deny);
    expect(result).toMatchObject({id:"new",verified:true,source:"a"});
    expect(created).toEqual([source.replace("idée","expérience")]);
  });
  it("fails closed for missing or overlapping matches",()=>{
    for(const input of ["a","aaa"])expect(()=>edit("replace_text",input,{match:"aa",text:"x"})).toThrow();
  });
  it("replaces a link destination without altering the label",()=>{
    expect(edit("update_link",source,{match:"https://example.org/a",text:"https://example.org/b"})).toBe(source.replace("/a)","/b)"));
    expect(()=>edit("update_link",source,{match:"https://example.org/a",text:"javascript:alert(1)"})).toThrow();
  });
  it("preserves literal replacement syntax",()=>{
    expect(edit("insert_after","abc",{match:"b",text:"$&"})).toBe("ab$&c");
  });
  it("requires a complete paragraph",()=>{
    expect(()=>edit("replace_paragraph",source,args)).toThrow();
    expect(edit("replace_paragraph",source,{...args,match:"**Une idée**"})).toContain("\n\nexpérience\n\n");
  });
  it("searches only regular sheets by default",async()=>{
    const {call}=mock();
    const find=(query:string)=>editorial("ulysses_search_text",{group:"group",query},call,deny);
    expect(await find("IDÉE")).toHaveLength(1);
    expect(await find("confidentiel")).toHaveLength(0);
  });
  it("exports in order without notes or overwrite",async()=>{
    const saved=process.env.ULYSSES_EXPORT_DIR;
    const dir=await mkdtemp(join(tmpdir(),"editorial-"));
    process.env.ULYSSES_EXPORT_DIR=dir;
    try{
      const run=()=>editorial("ulysses_export_markdown",{group:"group"},mock().call,deny) as Promise<{path:string}>;
      const a=await run(),b=await run();
      expect(a.path).not.toBe(b.path);
      expect(await readFile(a.path,"utf8")).toBe(source+"\n\nÀ bientôt !\n");
    }finally{
      if(saved===undefined)delete process.env.ULYSSES_EXPORT_DIR;
      else process.env.ULYSSES_EXPORT_DIR=saved;
      await rm(dir,{recursive:true});
    }
  });
});
