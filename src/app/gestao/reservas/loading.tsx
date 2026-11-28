export default function ReservationsLoading() {
  return <section className="reservationWorkspace reservationLoading" aria-busy="true" aria-label="Carregando reservas">
    <header className="reservationMasthead">
      <div className="reservationMastheadCopy">
        <p className="reservationKicker">Hospedagem · operação</p>
        <h1>Reservas</h1>
        <p className="reservationLead">Atualizando o registro operacional da Vila Corada.</p>
      </div>
      <div className="reservationLoadingSource" aria-hidden="true" />
    </header>
    <div className="reservationLoadingMetrics" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => <span key={index} />)}
    </div>
    <section className="reservationRegister">
      <div className="reservationRegisterHeader">
        <div><p className="reservationKicker">Registro de estadias</p><h2>Reservas reais</h2></div>
        <p>Conferindo novas reservas, edições e cancelamentos…</p>
      </div>
      <div className="reservationLoadingFilters" aria-hidden="true" />
      <div className="reservationLoadingList" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => <span key={index} />)}
      </div>
    </section>
  </section>;
}
