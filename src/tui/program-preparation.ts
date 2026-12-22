import type {LiveFileText} from './file-content-stream.js';
export interface PreparedFile {readonly path:string;readonly operation:'write'|'edit';readonly live?:LiveFileText}
interface JsonFrame {kind:'object'|'array';state:'key'|'colon'|'value'|'comma';key?:string;eligible:boolean;trail?:(string|number)[];index?:number}
export class ProgramPreparation {
  private readonly frames:JsonFrame[]=[];
  private jsonString=false;private jsonKind:'key'|'code'|'data_path'|'skip'='skip';private jsonValue='';
  private jsonEscape=false;private jsonUnicode='';private jsonDigits=0;
  private context='';private quote='';private literal='';private literalLarge=false;private jsEscape=false;
  private jsUnicode='';private jsDigits=0;private dynamic=false;private action:'write'|'edit'|undefined;
  private slash=false;private comment:''|'line'|'block'='';private star=false;
  private prepared:readonly PreparedFile[]=[];
  private readonly targets:{trail:(string|number)[];path:string}[]=[];
  private readonly bindings:{trail:(string|number)[];operation:'write'|'edit'}[]=[];
  private readonly aliases=new Map<string,(string|number)[]>();
  constructor(private readonly wrappedArgs=false){}
  get files():readonly PreparedFile[]{return this.prepared;}
  push(chunk:string):void {
    for(const char of chunk){
      if(this.jsonString){
        if(this.jsonDigits){this.jsonUnicode+=char;if(--this.jsonDigits===0){if(/^[a-f\d]{4}$/i.test(this.jsonUnicode))this.decoded(String.fromCharCode(parseInt(this.jsonUnicode,16)));this.jsonUnicode='';}continue;}
        if(this.jsonEscape){this.jsonEscape=false;if(char==='u'){this.jsonDigits=4;continue;}this.decoded(({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f'} as Record<string,string>)[char]??char);continue;}
        if(char==='\\'){this.jsonEscape=true;continue;}
        if(char==='"'){
          this.jsonString=false;const parent=this.frames.at(-1);
          if(parent&&this.jsonKind==='key'){parent.key=this.jsonValue;parent.state='colon';}
          else if(parent){
            if(this.jsonKind==='data_path'&&parent.trail&&this.jsonValue.length<=1024&&this.targets.length<64){this.targets.push({trail:parent.trail,path:this.jsonValue});this.refreshTargets();}
            parent.state='comma';
          }
          this.jsonValue='';continue;
        }
        this.decoded(char);continue;
      }
      const parent=this.frames.at(-1);
      if(char==='"'){
        this.jsonString=true;this.jsonKind=parent?.kind==='object'&&parent.state==='key'?'key':parent?.eligible&&parent.state==='value'&&parent.key==='code'?'code':parent?.trail&&parent.state==='value'&&['path','file_path'].includes(parent.key??'')?'data_path':'skip';continue;
      }
      if(char==='{'||char==='['){
        if(this.frames.length>=128)return;
        const trail=parent?.eligible&&parent.key==='data'?[]:parent?.trail?[...parent.trail,parent.kind==='array'?parent.index??0:parent.key??'']:undefined;
        this.frames.push({kind:char==='{'?'object':'array',state:char==='{'?'key':'value',eligible:!parent||this.wrappedArgs&&this.frames.length===1&&parent.key==='args',trail,index:0});continue;
      }
      if(char==='}'||char===']'){this.frames.pop();const upper=this.frames.at(-1);if(upper)upper.state='comma';continue;}
      if(char===':'&&parent){parent.state='value';continue;}
      if(char===','&&parent){parent.state=parent.kind==='object'?'key':'value';parent.key=undefined;if(parent.kind==='array')parent.index=(parent.index??0)+1;}
    }
  }
  private decoded(char:string):void {
    if(this.jsonKind==='key'||this.jsonKind==='data_path'){if(this.jsonValue.length<(this.jsonKind==='key'?64:1025))this.jsonValue+=char;}
    else if(this.jsonKind==='code')this.code(char);
  }
  private code(char:string):void {
    if(this.comment==='line'){if(char==='\n'){this.comment='';this.context+='\n';}return;}
    if(this.comment==='block'){if(this.star&&char==='/'){this.comment='';this.star=false;}else this.star=char==='*';return;}
    if(this.quote){
      if(this.jsDigits){this.jsUnicode+=char;if(--this.jsDigits===0){if(/^[a-f\d]+$/i.test(this.jsUnicode))this.addLiteral(String.fromCharCode(parseInt(this.jsUnicode,16)));this.jsUnicode='';}return;}
      if(this.jsEscape){this.jsEscape=false;if(char==='u'||char==='x'){this.jsDigits=char==='u'?4:2;return;}this.addLiteral(({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f'} as Record<string,string>)[char]??char);return;}
      if(char==='\\'){this.jsEscape=true;return;}
      if(char===this.quote){
        if(this.action&&!this.dynamic&&!this.literalLarge&&this.literal.trim()&&this.prepared.length<64&&!this.prepared.some(file=>file.path===this.literal))
          this.prepare(this.literal,this.action);
        this.remember((this.literalLarge?'__string__':JSON.stringify(this.literal)));
        this.quote='';this.literal='';this.action=undefined;return;
      }
      if(this.quote==='`'&&char==='{'&&this.literal.endsWith('$'))this.dynamic=true;
      this.addLiteral(char);return;
    }
    if(this.slash){this.slash=false;if(char==='/'||char==='*'){this.comment=char==='/'?'line':'block';return;}this.remember('/');}
    if(char==='/'){this.slash=true;return;}
    if(char==='"'||char==="'"||char==='`'){
      const match=/\b(?:tools|functions)\s*(?:\.\s*(write_file|edit_file)|\[\s*"(write_file|edit_file)"\s*\])\s*\(\s*\{[^{}]{0,256}(?:\bpath|\bfile_path|"path"|"file_path")\s*:\s*$/.exec(this.context.slice(-512))
        ?? /\btools\.\$result\s*\(\s*"(write_file|edit_file)"\s*,\s*\{[^{}]{0,256}(?:\bpath|"path")\s*:\s*$/.exec(this.context.slice(-512));
      const tool=match?.[1]??match?.[2];this.action=tool?(tool==='edit_file'?'edit':'write'):undefined;
      this.quote=char;this.literal='';this.literalLarge=false;this.dynamic=false;return;
    }
    this.remember(char);
    if(char===')'||char===';')this.dataBindings();
  }
  private remember(text:string):void {this.context+=text;if(this.context.length>4096)this.context=this.context.slice(-512);}
  private prepare(path:string,operation:'write'|'edit'):void {
    if(path.trim()&&this.prepared.length<64&&!this.prepared.some(file=>file.path===path))this.prepared=Object.freeze([...this.prepared,Object.freeze({path,operation})]);
  }
  private dataTrail(source:string): (string|number)[]|undefined {
    const match=/^(tools\.\$data|[A-Za-z_$][\w$]*)(.*)$/.exec(source.trim());if(!match)return;
    const base=match[1]==='tools.$data'?[]:this.aliases.get(match[1]!);if(!base)return;
    const trail=[...base];let suffix=match[2]!;
    while(suffix.trim()){
      const part=/^\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(\d+|"(?:\\.|[^"\\])*")\s*\])(.*)$/s.exec(suffix);if(!part)return;
      trail.push(part[1]??(part[2]!.startsWith('"')?JSON.parse(part[2]!):Number(part[2])));suffix=part[3]!;
    }
    return trail;
  }
  private dataBindings():void {
    const source='(?:tools\\.\\$data|[A-Za-z_$][\\w$]*)(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*|\\s*\\[\\s*(?:\\d+|"[^"\\r\\n]*")\\s*\\])*';
    const alias=new RegExp('\\bconst\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*('+source+')\\s*;$').exec(this.context.slice(-512));
    if(alias&&this.aliases.size<32){const trail=this.dataTrail(alias[2]!);if(trail)this.aliases.set(alias[1]!,trail);}
    const loop=new RegExp('\\bfor\\s*\\(\\s*const\\s+([A-Za-z_$][\\w$]*)\\s+of\\s+('+source+')\\s*\\)$').exec(this.context.slice(-512));
    if(loop&&this.aliases.size<32){const trail=this.dataTrail(loop[2]!);if(trail)this.aliases.set(loop[1]!,[...trail,'*']);}
    const call=new RegExp('\\btools\\.\\s*(write_file|edit_file)\\s*\\(\\s*('+source+')\\s*\\)$').exec(this.context.slice(-512));
    if(call&&this.bindings.length<64){const trail=this.dataTrail(call[2]!);if(trail){this.bindings.push({trail,operation:call[1]==='edit_file'?'edit':'write'});this.refreshTargets();}}
  }
  private refreshTargets():void {
    for(const target of this.targets)for(const binding of this.bindings)
      if(binding.trail.length===target.trail.length&&binding.trail.every((part,index)=>part==='*'||part===target.trail[index]))this.prepare(target.path,binding.operation);
  }
  private addLiteral(char:string):void {if(this.literal.length<(this.action?1024:64))this.literal+=char;else this.literalLarge=true;}
}
