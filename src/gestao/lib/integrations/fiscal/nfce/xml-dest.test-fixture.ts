/**
 * XML de uma nota de consumo SEM cliente identificado, exatamente como o sistema montava antes de aceitar CNPJ e nome
 * (gerado pelo código do commit e714dea com a entrada de regressionInput() em xml-dest.test.ts). É o "antes" do teste
 * de regressão: se uma letra deste XML mudar para uma nota sem documento, o teste falha. Tudo sintético.
 */
export const GOLDEN_PRODUCTION_WITHOUT_RECIPIENT = [
  `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe24261111222333000181650010000000071482917359"><ide><cUF>24</cUF><cNF>48291735</cNF><natOp>VENDA DE MERCADORIA</natOp><mod>65</mod><serie>1</serie><nNF>7</nNF><dhEmi>2026-11-29T12:00:00-03:00</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>2414209</cMunFG><tpImp>4</tpImp><tpEmis>1</tpEmis><cDV>9</cDV><tpAmb>1</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal><indPres>1</indPres><procEmi>0</procEmi><verProc>VilaCorada-Gestao-1</verProc></ide>`,
  `<emit><CNPJ>11222333000181</CNPJ><xNome>EMPRESA SINTETICA DE HOSPEDAGEM LTDA</xNome><xFant>Pousada Sintética</xFant><enderEmit><xLgr>Rua das Gaivotas</xLgr><nro>100</nro><xBairro>Centro</xBairro><cMun>2414209</cMun><xMun>TIBAU DO SUL</xMun><UF>RN</UF><CEP>59178000</CEP><cPais>1058</cPais><xPais>BRASIL</xPais></enderEmit><IE>200000001</IE><CRT>1</CRT></emit>`,
  `<det nItem="1"><prod><cProd>MB-AGUA</cProd><cEAN>SEM GTIN</cEAN><xProd>Água mineral sem gás 500 ml</xProd><NCM>22011000</NCM><CEST>0300504</CEST><CFOP>5405</CFOP><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>5.00</vUnCom><vProd>10.00</vProd><cEANTrib>SEM GTIN</cEANTrib><uTrib>UN</uTrib><qTrib>2.0000</qTrib><vUnTrib>5.00</vUnTrib><indTot>1</indTot></prod><imposto><ICMS><ICMSSN500><orig>0</orig><CSOSN>500</CSOSN></ICMSSN500></ICMS><PIS><PISNT><CST>04</CST></PISNT></PIS><COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS></imposto></det>`,
  `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>10.00</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>10.00</vNF></ICMSTot></total>`,
  `<transp><modFrete>9</modFrete></transp><pag><detPag><tPag>01</tPag><vPag>10.00</vPag></detPag></pag></infNFe></NFe>`,
].join("");

/** sha256 do XML completo (os três itens de buildInput()), montado pelo mesmo código de antes. */
export const GOLDEN_SHA256 = {
  productionWithoutRecipient: "1687ca91aff5c701ca7da17e373b6ce36bf26f563a38d8f1dd8a233d3032b93c",
  homologationWithoutRecipient: "e39267d41eceac1edd14e48575483051bd885235968c744075ea64f0d2d4ee3d",
  productionWithoutRecipientWithInfo: "8e47550e200766d50f1cead4a32ef4b11b62879bf2267258e4750119c2f9077c",
  productionCpfOnly: "0e5129082fb019c6e05b5208bf6dc098f9176a21bd1132cd516c3457ee75b75f",
  homologationCpfOnly: "81e4654fd552cc0002b8a3b1569875f4b8259cf7e9474922bdb702d1111c1ca8",
} as const;
