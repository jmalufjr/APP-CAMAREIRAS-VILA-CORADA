import "server-only";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { DanfseXmlParser, type DanfseData, type DanfsePessoa } from "@notaas/danfse-viewer";
import { LOGO_NFSE_PNG_BASE64 } from "@notaas/danfse-viewer/dist/logo.js";
import { PDFDocument, StandardFonts, rgb, degrees, type PDFFont } from "pdf-lib";
import { embedBrandLogo } from "./brand-logo.server";

const NS = "http://www.sped.fazenda.gov.br/nfse";
const money = (value: string) => {
  if (!value) return "-";
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw new Error("FISCAL_PDF_INVALID");
  const [whole, fraction = ""] = value.split(".");
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  return `R$ ${(cents / BigInt(100)).toLocaleString("pt-BR")},${String(cents % BigInt(100)).padStart(2, "0")}`;
};
function at(parent: Element | null, path: string): Element | null {
  let current = parent;
  for (const name of path.split("/")) {
    if (!current) return null;
    const children: Element[] = Array.from(current.childNodes).filter(n => n.nodeType === 1)
      .map(n => n as Element).filter(n => n.namespaceURI === NS && n.localName === name);
    if (children.length > 1) throw new Error("FISCAL_PDF_INVALID");
    current = children[0] ?? null;
  }
  return current;
}

/** Only the archived, authorized XML is accepted. No reservation prices or network reads. */
export async function parseDanfse(xml: string, expected: {key:string; number?:string; cancelled:boolean}) {
  if (xml.length > 4_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/^\d{50}$/.test(expected.key)) throw new Error("FISCAL_PDF_INVALID");
  const document = new DOMParser({onError:()=>{throw new Error("FISCAL_PDF_INVALID");}}).parseFromString(xml,"text/xml");
  const root = document.documentElement;
  if (!root || root.namespaceURI !== NS || root.localName !== "NFSe") throw new Error("FISCAL_PDF_INVALID");
  const info = at(root,"infNFSe"); const dps = at(info,"DPS/infDPS");
  const value = (path:string) => at(info,path)?.textContent?.trim() ?? "";
  const input = (path:string) => at(dps,path)?.textContent?.trim() ?? "";
  if (!info || !dps || info.getAttribute("Id") !== `NFS${expected.key}`
    || !/^\d{1,20}$/.test(value("nNFSe")) || (expected.number && value("nNFSe") !== expected.number)
    || value("cStat") !== "100" || !["1","2"].includes(input("tpAmb")) || !input("serv/cServ/xDescServ")
    || !input("valores/vServPrest/vServ") || !value("valores/vLiq")) throw new Error("FISCAL_PDF_INVALID");
  const data = await new DanfseXmlParser().parse(xml);
  // Preserve explicit zero amounts: the upstream parser renders some zeros as absent.
  data.vServ = money(input("valores/vServPrest/vServ"));
  data.vLiq = money(value("valores/vLiq"));
  data.vTotalRet = money(value("valores/vTotalRet"));
  data.vDescIncond = data.vDescIncondISSQN = money(input("valores/vDescCondIncond/vDescIncond"));
  data.vDescCond = money(input("valores/vDescCondIncond/vDescCond"));
  data.vBC = money(value("valores/vBC")); data.vISSQN = money(value("valores/vISSQN"));
  data.vRetIRRF = money(input("valores/trib/tribFed/vRetIRRF")); data.vRetCP = money(input("valores/trib/tribFed/vRetCP"));
  // Original cStat remains 100 after cancellation; the separately verified event wins.
  data.cancelada = expected.cancelled; data.substituida = false;
  data.cStat = expected.cancelled ? "CANCELADA" : "NFS-e Gerada";
  if (!at(dps,"IBSCBS") && !at(info,"IBSCBS")) {
    data.destinatarioIgualTomador = false;
    data.exclRedBC = "-"; // Do not synthesize an IBS/CBS base from ISS/PIS for an absent group.
  }
  data.xDescServ = input("serv/cServ/xDescServ");
  if (!data.qrCodeDataUri.startsWith("data:image/png;base64,")) throw new Error("FISCAL_PDF_INVALID");
  return data;
}

type Cell = {label:string; value:string; span?:number; title?:boolean};
const cell = (label:string,value:string,span=1):Cell=>({label,value,span});
const title = (label:string):Cell=>({label,value:"",title:true});

const MM = 72 / 25.4;
/** Alturas tentadas para a faixa da logomarca, da preferida à menor. */
const BRAND_STRIPS = [14 * MM, 11 * MM, 8 * MM];

/**
 * A4, one page, same block order as NT 008 v1.02. Entirely in memory.
 *
 * brandStrip: faixa fina com a logomarca da pousada ACIMA do quadro oficial, fora dele. Só para nota EMITIDA pela
 * pousada; quem chama decide (nota de terceiro tomada pela pousada sai sem a faixa, que é o padrão). O quadro desce
 * inteiro e nenhuma linha fixa do modelo nacional muda; a altura da faixa sai das duas áreas de texto livre. Se por
 * causa da faixa alguma linha de texto deixaria de caber, a faixa diminui e, no limite, some: o quadro nunca perde
 * conteúdo. Qualquer falha com a logomarca também cai no PDF sem faixa.
 */
export async function renderDanfse(data: DanfseData, options: { brandStrip?: boolean } = {}) {
  if (options.brandStrip) {
    let plain: Awaited<ReturnType<typeof drawDanfse>> | null = null;
    for (const strip of BRAND_STRIPS) {
      try {
        const branded = await drawDanfse(data, strip);
        if (branded.lostLines > 0) plain ??= await drawDanfse(data, 0);
        if (!plain || branded.lostLines <= plain.lostLines) return branded.pdf;
      } catch {
        // Tenta uma faixa menor; se nenhuma servir, sai o PDF sem faixa logo abaixo.
      }
    }
    if (plain) return plain.pdf;
  }
  return (await drawDanfse(data, 0)).pdf;
}

/** strip: quanto o quadro desce para dar lugar à faixa da logomarca (0 = sem faixa, o modelo de sempre). */
async function drawDanfse(data: DanfseData, strip: number) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`NFS-e ${data.nNFSe}`); pdf.setAuthor("Vila Corada"); pdf.setCreator("Vila Corada - DANFSe");
  const page = pdf.addPage([595.28,841.89]);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = 585.28, left = 5, top = 5 + strip, bottom = 836.89;
  let lostLines = 0; // linhas de texto que não couberam na sua célula
  if (strip > 0) {
    const brand = await embedBrandLogo(pdf, "colour");
    if (!brand) throw new Error("FISCAL_PDF_BRAND");
    const size = brand.scaleToFit(width, strip - 3);
    page.drawImage(brand, { x: left, y: 841.89 - 5 - size.height, width: size.width, height: size.height });
  }
  const black = rgb(0,0,0), gray = rgb(.95,.95,.95);
  const drawText = (text:string,x:number,y:number,w:number,h:number,font:PDFFont,size:number) => {
    // Never silently replace unsupported names. A failed encoding returns an unavailable PDF.
    const cleaned = text.replace(/[\u0000-\u001f]/g," ").replace(/\s+/g," ").trim();
    const words = cleaned.split(" "); const lines:string[]=[]; let line="";
    for (const word of words) {
      if (font.widthOfTextAtSize(line ? `${line} ${word}` : word,size)<=w) {line=line?`${line} ${word}`:word;continue;}
      if(line) lines.push(line); line="";
      for(const char of word) {
        if(font.widthOfTextAtSize(line+char,size)>w){lines.push(line);line="";}
        line+=char;
      }
    }
    if(line)lines.push(line);
    const limit=Math.max(1,Math.floor(h/(size+1.5)));
    if(lines.length>limit){
      lostLines+=lines.length-limit;
      lines.length=limit;
      let last=lines[limit-1];while(last && font.widthOfTextAtSize(last+"...",size)>w)last=last.slice(0,-1);
      lines[limit-1]=last+"...";
    }
    lines.forEach((text,index)=>page.drawText(text,{x,y:841.89-y-size-index*(size+1.5),size,font,color:black}));
  };
  const rect=(x:number,y:number,w:number,h:number,fill=false)=>page.drawRectangle({x,y:841.89-y-h,width:w,height:h,borderColor:black,borderWidth:.5,...(fill?{color:gray}:{})});
  let y=top;
  const row=(cells:Cell[],height=25,columns=4)=>{
    if(y+height>bottom)throw new Error("FISCAL_PDF_LAYOUT");
    let x=left;
    for(const c of cells){
      const w=width/columns*(c.span??1);rect(x,y,w,height,!!c.title);
      if(c.title)drawText(c.label.toUpperCase(),x+4,y+5,w-8,height-8,bold,7);
      else {
        const labelHeight=height>=29?15:8;
        drawText(c.label,x+4,y+3,w-8,labelHeight,bold,6);
        drawText(c.value||"-",x+4,y+labelHeight+4,w-8,height-labelHeight-6,normal,7);
      }
      x+=w;
    }
    y+=height;
  };
  const suppressed=(text:string)=>{rect(left,y,width,18);drawText(text,left+4,y+4,width-8,12,normal,7);y+=18;};
  const person=(heading:string,p:DanfsePessoa|null,empty:string)=>{
    if(!p){suppressed(empty);return;}
    row([title(heading),cell("CNPJ / CPF / NIF",p.doc),cell("Inscrição Municipal",p.IM),cell("Telefone",p.fone)],23);
    row([cell("Nome / Nome Empresarial",p.xNome,2),cell("Município / UF",p.municipioUf),cell("Código IBGE / CEP",p.ibgeCep)],23);
    row([cell("Endereço",p.endereco,2),cell("E-mail",p.email,2)],23);
  };
  rect(left,y,width,34,true);
  const logo=await pdf.embedPng(Buffer.from(LOGO_NFSE_PNG_BASE64,"base64"));
  const logoScale=logo.scaleToFit(113,25);
  page.drawImage(logo,{x:left+7,y:841.89-y-5-logoScale.height,width:logoScale.width,height:logoScale.height});
  drawText("DANFSe v2.0",left+175,y+4,220,12,bold,9);
  drawText("Documento Auxiliar da NFS-e",left+175,y+16,230,12,bold,9);
  drawText(`${data.municipio} | ${data.ambGer} | ${data.tpAmb}`,left+width*.75,y+4,width*.25-8,26,normal,7);
  y+=34;
  // QR spans the four identification rows, never a public third-party URL.
  const identificationTop=y;
  const identityWidth=width*.75;
  rect(left,y,identityWidth,22);drawText("CHAVE DE ACESSO DA NFS-E",left+4,y+3,identityWidth-8,8,bold,7);
  drawText(data.chaveAcesso,left+4,y+12,identityWidth-8,9,normal,7);y+=22;
  const identityRow=(fields:[string,string][])=>{
    fields.forEach(([label,value],index)=>{
      const x=left+index*identityWidth/3;rect(x,y,identityWidth/3,26);
      drawText(label,x+4,y+2,identityWidth/3-8,15,bold,7);
      drawText(value,x+4,y+16,identityWidth/3-8,9,normal,7);
    });y+=26;
  };
  identityRow([["NÚMERO DA NFS-E",data.nNFSe],["COMPETÊNCIA",data.dCompet],["EMISSÃO DA NFS-E",data.dhProc]]);
  identityRow([["NÚMERO DA DPS",data.nDPS],["SÉRIE DA DPS",data.serie],["EMISSÃO DA DPS",data.dhEmi]]);
  identityRow([["EMITENTE DA NFS-E",data.tpEmit],["SITUAÇÃO DA NFS-E",data.cStat],["FINALIDADE",data.finNFSe]]);
  const qr=await pdf.embedPng(data.qrCodeDataUri);const qrX=left+identityWidth;
  rect(qrX,identificationTop,width*.25,y-identificationTop);
  page.drawImage(qr,{x:qrX+(width*.25-48)/2,y:841.89-identificationTop-54,width:48,height:48});
  drawText("A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e.",qrX+5,identificationTop+58,width*.25-10,40,normal,6);
  person("Prestador / Fornecedor",data.prestador,"");
  row([cell("Simples Nacional na data de competência",data.prestador.opSimpNac,2),cell("Regime de apuração tributária pelo SN",data.prestador.regApTribSN,2)],23);
  person("Tomador / Adquirente",data.tomador,"TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e");
  if(data.destinatarioIgualTomador)suppressed("O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO");
  else person("Destinatário",data.destinatario,"DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e");
  person("Intermediário",data.intermediario,"INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e");
  row([title("Serviço prestado"),cell("Tributação Nacional / Municipal",data.codTrib),cell("Código da NBS",data.cNBS),cell("Local da prestação / UF / País",data.localPrestacao)],25);
  rect(left,y,width,13);drawText(data.descCodTrib,left+4,y+2,width-8,10,normal,7);y+=13;
  // Reserve remaining mandatory blocks before allocating the two free-text areas.
  const taxHeight=(data.issqnNaoSujeito?18:100)+(data.exibirPisCofins?50:25)+125+75;
  const freeHeight=bottom-y-taxHeight;
  if(freeHeight<52)throw new Error("FISCAL_PDF_LAYOUT");
  const descriptionHeight=Math.floor(freeHeight*.58);
  row([cell("Descrição do serviço",data.xDescServ,4)],descriptionHeight);
  if(data.issqnNaoSujeito)suppressed("TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN");
  else{
    row([title("Tributação Municipal (ISSQN)"),cell("Tipo de tributação",data.tribISSQN),cell("Município / UF / País de incidência",data.localIncid,2)]);
    row([cell("Regime especial",data.regEspTrib),cell("Tipo de imunidade",data.tpImunidade),cell("Suspensão da exigibilidade",data.tpSusp),cell("Número do processo",data.nProcesso)]);
    row([cell("Benefício Municipal",data.tpBM),cell("Cálculo do BM",data.calcBM),cell("Deduções / Reduções",data.totDedRed),cell("Desconto incondicionado",data.vDescIncondISSQN)]);
    row([cell("Base de cálculo ISSQN",data.vBC),cell("Alíquota aplicada",data.pAliqAplic),cell("Retenção do ISSQN",data.tpRetISSQN),cell("ISSQN apurado",data.vISSQN)]);
  }
  row([title("Tributação Federal (exceto CBS)"),cell("IRRF",data.vRetIRRF),cell("Contribuição previdenciária retida",data.vRetCP),cell("Contribuições sociais retidas",data.vRetCSLL)]);
  if(data.exibirPisCofins)row([cell("PIS - Débito apuração própria",data.vPis),cell("COFINS - Débito apuração própria",data.vCofins),cell("Descrição das contribuições sociais retidas",data.tpRetPisCofins,2)]);
  row([title("Tributação IBS / CBS"),cell("CST / cClassTrib",data.cstClass),cell("Indicador de operação / IBGE / Município / UF",data.indOpLocal,2)]);
  row([cell("Exclusões / Reduções da BC",data.exclRedBC),cell("BC após exclusões / reduções",data.vBCIbs),cell("Reduções de alíquotas IBS / CBS",data.redAliq),cell("Alíquota IBS UF / Municipal",data.aliqIbs)]);
  row([cell("Alíquota efetiva IBS Municipal",data.pAliqEfetMun),cell("Valor apurado IBS Municipal",data.vIBSMun),cell("Alíquota efetiva IBS Estadual",data.pAliqEfetUF),cell("Valor apurado IBS Estadual",data.vIBSUF)]);
  row([cell("Valor total apurado IBS",data.vIBSTot),cell("Alíquota CBS",data.pCBS),cell("Alíquota efetiva CBS",data.pAliqEfetCBS),cell("Valor total apurado CBS",data.vCBS)]);
  // Empty spacer is not a fiscal value; reserve a distinct total heading per NT block order.
  row([title("Valor total da NFS-e"),cell("Valor da operação / serviço",data.vServ),cell("Desconto incondicionado",data.vDescIncond),cell("Desconto condicionado",data.vDescCond)]);
  row([cell("Total das retenções (ISSQN / Federais)",data.vTotalRet,2),cell("Valor líquido da NFS-e",data.vLiq,2)]);
  row([cell("Total IBS / CBS",data.totIbsCbs,2),cell("Valor líquido NFS-e + IBS/CBS",data.vTotNF,2)]);
  row([cell("Informações complementares",data.infoCompl,4)],bottom-y);
  page.drawRectangle({x:left,y:841.89-bottom,width,height:bottom-top,borderWidth:1,borderColor:black});
  if(data.cancelada)page.drawText("CANCELADA",{x:100,y:290-strip/2,size:65,font:bold,color:rgb(.65,.05,.05),opacity:.22,rotate:degrees(40)});
  if(data.homologacao)page.drawText("NFS-e SEM VALIDADE JURÍDICA",{x:140,y:805-strip,size:9,font:bold,color:rgb(.85,0,0)});
  return { pdf: Buffer.from(await pdf.save()), lostLines };
}
