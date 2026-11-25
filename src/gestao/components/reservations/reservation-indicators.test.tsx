import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {ReservationIndicators} from "./reservation-indicators";
describe("unified reservation indicators",()=>{
  it("gives each status the same component and preserves all four meanings",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators stage="reserved" completed={false} financialReason="Saldo pendente" originName="direct" fiscalAvailable/>);
    expect((html.match(/data-tone=/g)??[])).toHaveLength(4);
    for(const text of ["Estadia: Reservada","Financeiro: Pendente","Canal: Direta","Fiscal: Sem nota vinculada"])expect(html).toContain(text);
    expect(html).not.toContain("reservationStatus");
  });
  it("shows a reservation without a Stays partner as direct under the property's confirmed rule",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators stage="reserved" completed={false} financialReason="Saldo pendente" originName={null} fiscalAvailable/>);
    expect(html).toContain("Canal: Direta");
  });
});
