import * as React from 'react';

interface ChessRulesProps {
  open: boolean;
  onboarding?: boolean;
  onClose: () => void;
}

const ChessRules: React.FC<ChessRulesProps> = ({ open, onboarding = false, onClose }) => {
  React.useEffect(() => {
    if (!open) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/40"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="chess-rules-title"
        className="max-h-[78vh] w-full max-w-[800px] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6 text-left shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="chess-rules-title" className="text-xl font-bold text-gray-900">
            {onboarding ? 'Как играть в шахматы' : 'Правила шахмат'}
          </h2>
          <button
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full text-2xl text-gray-500 hover:bg-gray-100"
          >
            ×
          </button>
        </div>

        {onboarding && (
          <div className="mb-4 grid gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-gray-800">
            <p><strong>1.</strong> Нажмите свою фигуру — доступные клетки подсветятся.</p>
            <p><strong>2.</strong> Нажмите подсвеченную клетку, чтобы сделать ход.</p>
            <p><strong>3.</strong> Белые ходят первыми. Следите за своим временем.</p>
          </div>
        )}

        <div className="space-y-4 text-sm leading-6 text-gray-700">
          <div>
            <h3 className="text-base font-bold text-gray-900">Цель партии</h3>
            <p>Поставьте мат королю соперника: он должен находиться под шахом, а у соперника не должно быть защиты. Партия также завершается, если соперник не успевает сделать ход до истечения времени.</p>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Ход игры</h3>
            <ul className="list-disc pl-5">
              <li>Белые ходят первыми, затем ходы передаются по очереди.</li>
              <li>Нажмите фигуру и затем подсвеченную клетку.</li>
              <li>Серый круг обозначает обычный ход. Обведённая клетка обозначает взятие.</li>
              <li>Свой король нельзя ставить под шах и оставлять под ударом.</li>
            </ul>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Как ходят фигуры</h3>
            <ul className="list-disc pl-5">
              <li><strong>Пешка:</strong> ходит вперёд и бьёт по диагонали. С исходной позиции может пройти на одну или две клетки.</li>
              <li><strong>Конь:</strong> ходит буквой «Г» и может перепрыгивать фигуры.</li>
              <li><strong>Слон:</strong> ходит по диагоналям.</li>
              <li><strong>Ладья:</strong> ходит по горизонтали и вертикали.</li>
              <li><strong>Ферзь:</strong> ходит по прямым и по диагоналям.</li>
              <li><strong>Король:</strong> ходит на одну клетку в любом направлении.</li>
            </ul>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Шах и мат</h3>
            <p>Шах означает, что королю угрожает фигура соперника. Мат означает, что от шаха нельзя защититься ни ходом короля, ни другой фигурой.</p>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Рокировка</h3>
            <p>Король сдвигается на две клетки к ладье, а ладья переносится через короля. Рокировка возможна, если король и ладья ещё не ходили, клетки между ними свободны, король не под шахом и не проходит через атакованную клетку.</p>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Превращение пешки</h3>
            <p>Дойдя до последнего ряда доски, пешка превращается в ферзя, ладью, слона или коня. Выберите фигуру перед завершением хода.</p>
          </div>

          <div>
            <h3 className="text-base font-bold text-gray-900">Время и ставка</h3>
            <p>До начала соперники выбирают контроль времени от 3 до 15 минут и добавку за ход от 0 до 5 секунд. Ставка составляет 10 внутренних звёзд; победителю начисляется 15 звёзд.</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-lg bg-emerald-700 px-4 py-3 font-bold text-white"
        >
          Понятно
        </button>
      </section>
    </div>
  );
};

export default ChessRules;
