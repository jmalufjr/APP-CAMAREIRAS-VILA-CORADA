import {describe,it,expect,vi,afterEach,beforeEach} from "vitest";
import {gzipSync} from "node:zlib";
vi.mock("server-only",()=>({}));
import {dpsId,unsignedDps,verifyIssuedXml,verifyCancellation,signDps,type DpsInput,unsignedCancellation,signCancellation,verifyRegisteredCancellation,portalErrors,fiscalRequest,nfseCancelReasonText} from "./invoice-transport.server";
import {SignedXml} from "xml-crypto";
import {OTHER_SYNTHETIC_CNPJ,SYNTHETIC_CNPJ,syntheticCertificate} from "./certificate.test-fixture";
const input:DpsInput={dpsNumber:2,competence:"2026-09-30",description:"Synthetic <stay> & service",amountCents:12345,recipient:{document:"",name:"",email:""}};
beforeEach(()=>vi.stubEnv("FISCAL_CNPJ",SYNTHETIC_CNPJ));
afterEach(()=>vi.unstubAllEnvs());
describe("production DPS contract",()=>{
  it("uses CNPJ discriminator, exact cents and escapes descriptions",()=>{
    expect(dpsId(2)).toMatch(/^DPS24142092\d{14}49002000000000000002$/);
    const xml=unsignedDps(input,new Date("2026-10-01T12:00:00Z"));
    expect(xml).toContain("<vServ>123.45</vServ>");expect(xml).toContain("Synthetic &lt;stay&gt; &amp; service");
    expect(xml).toContain("<dhEmi>2026-10-01T08:59:00-03:00</dhEmi>");
    expect(xml).not.toContain("<toma>");
    expect(unsignedDps({...input,recipient:{document:"52998224725",name:"Synthetic",email:""}})).toContain("<toma><CPF>52998224725</CPF><xNome>Synthetic</xNome></toma>");
    expect(()=>unsignedDps({...input,amountCents:1.25})).toThrow();
  });
  it("verifies exact embedded DPS, status, issuer, amount and recipient on readback",()=>{
    const key="1".repeat(50);
    const xml=`<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${key}"><nNFSe>123</nNFSe><cStat>100</cStat>${unsignedDps(input).replace(/<\?xml[^>]+>/,"")}</infNFSe></NFSe>`;
    const encode=(value:string)=>gzipSync(value).toString("base64");
    expect(verifyIssuedXml(encode(xml),key,input).number).toBe("123");
    for(const invalid of [xml.replace("123.45","123.46"),xml.replace("<cStat>100","<cStat>101"),xml.replace(dpsId(2),dpsId(3)),xml.replace("<nNFSe>123</nNFSe>","<nNFSe>123</nNFSe><nNFSe>456</nNFSe>"),`<!DOCTYPE x>${xml}`]) expect(()=>verifyIssuedXml(encode(invalid),key,input)).toThrow();
  });
  it("does not sign without validated server certificate",()=>{
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64","");
    expect(()=>signDps(input)).toThrow("CERTIFICATE_MISSING");
  });
  it("le o CNPJ do emitente de FISCAL_CNPJ e gera a mesma saida, byte a byte, da versao com constante",()=>{
    // Copia literal da implementacao anterior, com a constante trocada por parametro.
    const escape=(value:string)=>value.replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"})[c]!);
    const referenceDpsId=(cnpj:string,number:number)=>`DPS24142092${cnpj}49002${String(number).padStart(15, "0")}`;
    const referenceUnsignedDps=(cnpj:string,dps:DpsInput,now:Date)=>{
      const recipient = dps.recipient;
      const tomador = recipient.document ? `<toma><${recipient.document.length === 11 ? "CPF" : "CNPJ"}>${recipient.document}</${recipient.document.length === 11 ? "CPF" : "CNPJ"}><xNome>${escape(recipient.name)}</xNome>${recipient.email ? `<email>${escape(recipient.email)}</email>` : ""}</toma>` : "";
      const issuedAt = new Date(now.getTime() - 3 * 3600000 - 60000).toISOString().slice(0,19) + "-03:00";
      return `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infDPS Id="${referenceDpsId(cnpj,dps.dpsNumber)}"><tpAmb>1</tpAmb><dhEmi>${issuedAt}</dhEmi><verAplic>VilaCorada-API-2</verAplic><serie>49002</serie><nDPS>${dps.dpsNumber}</nDPS><dCompet>${dps.competence}</dCompet><tpEmit>1</tpEmit><cLocEmi>2414209</cLocEmi><prest><CNPJ>${cnpj}</CNPJ><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib></prest>${tomador}<serv><locPrest><cLocPrestacao>2414209</cLocPrestacao></locPrest><cServ><cTribNac>090102</cTribNac><xDescServ>${escape(dps.description)}</xDescServ></cServ></serv><valores><vServPrest><vServ>${(dps.amountCents / 100).toFixed(2)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><tribFed><piscofins><CST>00</CST><tpRetPisCofins>0</tpRetPisCofins></piscofins></tribFed><totTrib><vTotTrib><vTotTribFed>0.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst><vTotTribMun>0.00</vTotTribMun></vTotTrib></totTrib></trib></valores></infDPS></DPS>`;
    };
    const now=new Date("2026-10-01T12:00:00Z");
    const cases:DpsInput[]=[input,{...input,dpsNumber:987654,recipient:{document:"52998224725",name:"Synthetic & <Guest>",email:"guest@example.test"}},
      {...input,dpsNumber:1,amountCents:999999999999,recipient:{document:OTHER_SYNTHETIC_CNPJ,name:"Synthetic Company",email:""}}];
    for(const cnpj of [SYNTHETIC_CNPJ,OTHER_SYNTHETIC_CNPJ]){
      vi.stubEnv("FISCAL_CNPJ",cnpj);
      for(const item of cases){
        expect(Buffer.from(dpsId(item.dpsNumber)).equals(Buffer.from(referenceDpsId(cnpj,item.dpsNumber)))).toBe(true);
        expect(Buffer.from(unsignedDps(item,now)).equals(Buffer.from(referenceUnsignedDps(cnpj,item,now)))).toBe(true);
      }
    }
  });
  it("falha fechado sem FISCAL_CNPJ valido",()=>{
    for(const invalid of ["","1122233300018","11222333000182","11.222.333/0001-81","00000000000000"]){
      vi.stubEnv("FISCAL_CNPJ",invalid);
      expect(()=>dpsId(2)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
      expect(()=>unsignedDps(input)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
      expect(()=>signDps(input)).toThrow("FISCAL_ENVIRONMENT_UNCONFIGURED");
    }
  });
  it("so assina quando o titular do certificado e a empresa de FISCAL_CNPJ",()=>{
    const certificate=syntheticCertificate(SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64",certificate.base64);
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE",certificate.passphrase);
    const signed=signDps(input);
    expect(signed).toContain(`<prest><CNPJ>${SYNTHETIC_CNPJ}</CNPJ>`);
    expect(signed).toContain("SignatureValue");
    vi.stubEnv("FISCAL_CNPJ",OTHER_SYNTHETIC_CNPJ);
    expect(()=>signDps(input)).toThrow("CERTIFICATE_SIGNING_FAILED");
  });
  it("validates cancellation with the exact key and both live gzip encodings",()=>{
    const key="2".repeat(50);
    const xml=`<evento xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento><pedRegEvento><infPedReg><tpAmb>1</tpAmb><chNFSe>${key}</chNFSe><e101101><xDesc>Cancelamento</xDesc></e101101></infPedReg></pedRegEvento></infEvento></evento>`;
    const compressed=gzipSync(xml).toString("base64");
    for(const arquivoXml of [compressed,Buffer.from(compressed).toString("base64")]){
      const data={tipoAmbiente:1,eventos:[{chaveAcesso:key,tipoEvento:101101,arquivoXml}]};
      expect(verifyCancellation(data,key).event).toBe(101101);
      expect(()=>verifyCancellation(data,"3".repeat(50))).toThrow();
      expect(()=>verifyCancellation({...data,tipoAmbiente:2},key)).toThrow();
    }
  });
});
describe("pedido de cancelamento da NFS-e (evento 101101)",()=>{
  // Chave no formato do portal: município 2414209, ambiente 2, inscrição 2 (CNPJ), o CNPJ da empresa e o resto.
  const key=()=>`241420922${SYNTHETIC_CNPJ}${"0".repeat(27)}`;
  it("segue o leiaute 1.01: Id PRE+chave+101101, sem nPedRegEvento, autor = a empresa, motivo escapado",()=>{
    const xml=unsignedCancellation({key:key(),code:"2",reason:"  Serviço   não prestado <hóspede> & cia  "},new Date("2026-12-19T15:00:00Z"));
    expect(xml).toBe(`<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infPedReg Id="PRE${key()}101101"><tpAmb>1</tpAmb><verAplic>VilaCorada-API-2</verAplic><dhEvento>2026-12-19T11:59:00-03:00</dhEvento><CNPJAutor>${SYNTHETIC_CNPJ}</CNPJAutor><chNFSe>${key()}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>2</cMotivo><xMotivo>Serviço não prestado &lt;hóspede&gt; &amp; cia</xMotivo></e101101></infPedReg></pedRegEvento>`);
    expect(`PRE${key()}101101`).toMatch(/^PRE[0-9]{8}(1[0-9]{14}|2[0-9A-Z]{14})[0-9]{33}$/);
    expect(xml).not.toContain("nPedRegEvento");
  });
  it("recusa chave de outra empresa, motivo fora de 1/2/9 e texto fora de 15 a 255 caracteres Latin-1",()=>{
    const ok={key:key(),code:"1" as const,reason:"Nota emitida com o valor errado"};
    expect(()=>unsignedCancellation({...ok,key:`241420922${OTHER_SYNTHETIC_CNPJ}${"0".repeat(27)}`})).toThrow("CANCELLATION_KEY_INVALID");
    expect(()=>unsignedCancellation({...ok,key:"1".repeat(50)})).toThrow("CANCELLATION_KEY_INVALID");
    expect(()=>unsignedCancellation({...ok,code:"3" as never})).toThrow("CANCEL_REASON_INVALID");
    for(const reason of ["curto demais","x".repeat(256),"Cancelada a pedido 🙂 do hóspede"]) expect(()=>nfseCancelReasonText(reason)).toThrow("CANCEL_REASON_INVALID");
    expect(nfseCancelReasonText("Linha um\nlinha dois  ")).toBe("Linha um linha dois");
  });
  it("assina infPedReg com o certificado da empresa; a assinatura confere e vai no fim do pedido",()=>{
    const certificate=syntheticCertificate(SYNTHETIC_CNPJ);
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64",certificate.base64);
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE",certificate.passphrase);
    const signed=signCancellation({key:key(),code:"1",reason:"Nota emitida com o valor errado"});
    expect(signed).toMatch(/<\/infPedReg><Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">.*<\/Signature><\/pedRegEvento>$/);
    expect(signed).toContain(`<Reference URI="#PRE${key()}101101">`);
    const cert=signed.match(/<X509Certificate>([^<]+)<\/X509Certificate>/)![1];
    const verifier=new SignedXml({publicCert:`-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----`});
    verifier.loadSignature(signed.match(/<Signature[\s\S]*<\/Signature>/)![0]);
    expect(verifier.checkSignature(signed)).toBe(true);
    // Motivo inválido não chega a abrir o certificado.
    expect(()=>signCancellation({key:key(),code:"1",reason:"curto"})).toThrow("CANCEL_REASON_INVALID");
  });
  it("o pedido só vai por POST em /nfse/{chave}/eventos, com o XML assinado",async()=>{
    await expect(fiscalRequest(`/nfse/${key()}/eventos`)).rejects.toThrow("FISCAL_PATH_INVALID");
    await expect(fiscalRequest(`/nfse/${key()}/eventos/101101/1`,"<x/>")).rejects.toThrow("FISCAL_PATH_INVALID");
    await expect(fiscalRequest(`/nfse/${key()}`,"<x/>")).rejects.toThrow("FISCAL_PATH_INVALID");
    await expect(fiscalRequest("/nfse")).rejects.toThrow("FISCAL_PATH_INVALID");
  });
  it("confere o evento devolvido pelo POST (eventoXmlGZipB64) e lê as recusas do portal",()=>{
    const xml=`<evento xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento><pedRegEvento><infPedReg><tpAmb>1</tpAmb><chNFSe>${key()}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc></e101101></infPedReg></pedRegEvento></infEvento></evento>`;
    const compressed=gzipSync(xml).toString("base64");
    expect(verifyRegisteredCancellation({tipoAmbiente:1,eventoXmlGZipB64:compressed},key())).toEqual({xml,event:101101});
    expect(()=>verifyRegisteredCancellation({tipoAmbiente:2,eventoXmlGZipB64:compressed},key())).toThrow("CANCELLATION_INVALID");
    expect(()=>verifyRegisteredCancellation({tipoAmbiente:1,eventoXmlGZipB64:compressed},"3".repeat(50))).toThrow("CANCELLATION_INVALID");
    expect(()=>verifyRegisteredCancellation({tipoAmbiente:1},key())).toThrow("CANCELLATION_INVALID");
    expect(portalErrors({erro:[{codigo:"E0822",descricao:"Fora do prazo\nlimite"}]})).toEqual([{code:"E0822",description:"Fora do prazo limite"}]);
    expect(portalErrors({erro:{codigo:"E1235",descricao:"Falha no esquema"}})).toEqual([{code:"E1235",description:"Falha no esquema"}]);
    expect(portalErrors({})).toEqual([]);
  });
});
