import { DatePipe } from '@angular/common';
import { ApiService } from '../services/api.service';
import { MarcacionDatosComponent } from './marcacion-datos.component';

describe('Reporte SUNAFIL', () => {
  const marca = (tipoEvento: number, hora: string) => ({
    personalId: 1, fechaJornal: '2026-11-25T00:00:00', tipoEvento, fecha: '2026-11-25T' + hora
  });
  let componente: MarcacionDatosComponent;

  beforeEach(() => {
    componente = new MarcacionDatosComponent(jasmine.createSpyObj<ApiService>('ApiService', ['getRegistroAsistencia']), new DatePipe('en-US'));
  });

  it('imprime ambos horarios y una única diferencia solo para Sin orden', () => {
    const marcas = [marca(1, '18:15:30'), marca(0, '07:59:55')];
    componente.registros = [...marcas, ...marcas.map(m => ({ ...m, ordenTrabajo: { id: 2, nombre: 'Proyecto' } }))];
    componente.procesarDatos();
    const write = jasmine.createSpy('write');
    spyOn(window, 'open').and.returnValue({
      document: { open() {}, write, close() {} }, focus() {}, print() {}
    } as unknown as Window);
    componente.generarReporteSunafil();
    const doc = new DOMParser().parseFromString(write.calls.mostRecent().args[0], 'text/html');
    expect(Array.from(doc.querySelectorAll('th'), th => th.textContent).slice(4))
      .toEqual(['IPROG', 'Ingreso', 'SPROG', 'Salida', 'Diferencia total']);
    const filas = Array.from(doc.querySelectorAll('tbody tr'), tr =>
      Array.from(tr.querySelectorAll('td'), td => td.textContent));
    expect(filas.find(f => f[0] === 'Sin orden')?.slice(4))
      .toEqual(['08:00:00', '07:59:55', '18:00:00', '18:15:30', '00:15:30']);
    expect(filas.find(f => f[0] === 'Proyecto')?.slice(4))
      .toEqual(['', '07:59:55', '', '18:15:30', '']);
  });

  it('deja el total vacío sin salida', () => {
    componente.registros = [marca(0, '08:00:00')];
    componente.procesarDatos();
    expect(componente.datos[0].diferencia).toBe('');
  });

  it('conserva el signo de la diferencia de salida independientemente del ingreso', () => {
    componente.registros = [marca(0, '08:15:00'), marca(1, '17:50:00')];
    componente.procesarDatos();
    expect(componente.datos[0].diferencia).toBe('-00:10:00');
  });

  it('calcula cero para una salida puntual aunque falte el ingreso', () => {
    componente.registros = [{ ...marca(1, '18:00:00'), ordenTrabajo: { nombre: 'Sin Orden' } }];
    componente.procesarDatos();
    expect(componente.datos[0].diferencia).toBe('00:00:00');
  });
});
