import * as React from 'react';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Chess, Square } from 'chess.js';
import './index.css';
import { useTelegram } from './telegram';
import { LobbyClient, MovePayload, PlayerColor, ServerClock } from './net';
import { trackAnalyticsEvent } from './analytics';
import ChessRules from './ChessRules';

interface ChessPiece {
  piece: string | null;
  color: 'black' | 'white' | null;
  hasMoved?: boolean;
}

function formatClock(milliseconds: number): string {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}


// Определяем initialBoard до его использования
const DEFAULT_MATCH_TIME_MS = 10 * 60 * 1000;
const MATCH_TIME_OPTIONS_MINUTES = [3, 5, 10, 15];
const INCREMENT_OPTIONS_SECONDS = [0, 1, 2, 3, 5];

const initialBoard: ChessPiece[][] = [
  [
    { piece: "rook", color: 'black', hasMoved: false },
    { piece: "knight", color: 'black' },
    { piece: "bishop", color: 'black' },
    { piece: "queen", color: 'black' },
    { piece: "king", color: 'black', hasMoved: false },
    { piece: "bishop", color: 'black' },
    { piece: "knight", color: 'black' },
    { piece: "rook", color: 'black', hasMoved: false }
  ],
  Array(8).fill({ piece: "pawn", color: 'black' }),
  Array(8).fill({ piece: null, color: null }),
  Array(8).fill({ piece: null, color: null }),
  Array(8).fill({ piece: null, color: null }),
  Array(8).fill({ piece: null, color: null }),
  Array(8).fill({ piece: "pawn", color: 'white' }),
  [
    { piece: "rook", color: 'white', hasMoved: false },
    { piece: "knight", color: 'white' },
    { piece: "bishop", color: 'white' },
    { piece: "queen", color: 'white' },
    { piece: "king", color: 'white', hasMoved: false },
    { piece: "bishop", color: 'white' },
    { piece: "knight", color: 'white' },
    { piece: "rook", color: 'white', hasMoved: false }
  ]
];

function boardFromFen(fen: string): { board: ChessPiece[][]; currentTurn: PlayerColor } {
  const [piecePlacement, activeColor, castlingRights] = fen.split(' ');
  const ranks = piecePlacement?.split('/');
  if (ranks?.length !== 8 || (activeColor !== 'w' && activeColor !== 'b')) {
    throw new Error('Invalid saved chess position');
  }

  const pieceNames: Record<string, string> = {
    p: 'pawn',
    n: 'knight',
    b: 'bishop',
    r: 'rook',
    q: 'queen',
    k: 'king',
  };
  const board = ranks.map((rank) => {
    const cells: ChessPiece[] = [];
    for (const symbol of rank) {
      const emptySquares = Number(symbol);
      if (Number.isInteger(emptySquares) && emptySquares >= 1 && emptySquares <= 8) {
        cells.push(...Array.from({ length: emptySquares }, () => ({ piece: null, color: null })));
        continue;
      }

      const piece = pieceNames[symbol.toLowerCase()];
      if (!piece) throw new Error('Invalid saved chess position');
      const color = symbol === symbol.toUpperCase() ? 'white' : 'black';
      cells.push({ piece, color });
    }
    if (cells.length !== 8) throw new Error('Invalid saved chess position');
    return cells;
  });

  const rights = castlingRights || '-';
  const homeRows = { white: 7, black: 0 };
  for (const color of ['white', 'black'] as const) {
    const king = board[homeRows[color]][4];
    if (king.piece === 'king' && king.color === color) {
      king.hasMoved = color === 'white'
        ? !/[KQ]/.test(rights)
        : !/[kq]/.test(rights);
    }

    for (const [col, right] of [[0, color === 'white' ? 'Q' : 'q'], [7, color === 'white' ? 'K' : 'k']] as const) {
      const rook = board[homeRows[color]][col];
      if (rook.piece === 'rook' && rook.color === color) rook.hasMoved = !rights.includes(right);
    }
  }

  return { board, currentTurn: activeColor === 'w' ? 'white' : 'black' };
}

function boardToFen(board: ChessPiece[][], currentTurn: PlayerColor): string {
  const pieceSymbols: Record<string, string> = {
    pawn: 'p',
    knight: 'n',
    bishop: 'b',
    rook: 'r',
    queen: 'q',
    king: 'k',
  };

  const ranks = board.map((row) => {
    let fenRank = '';
    let emptyCount = 0;
    for (const cell of row) {
      if (!cell.piece || !cell.color) {
        emptyCount += 1;
        continue;
      }
      if (emptyCount > 0) {
        fenRank += String(emptyCount);
        emptyCount = 0;
      }
      const symbol = pieceSymbols[cell.piece];
      fenRank += cell.color === 'white' ? symbol.toUpperCase() : symbol;
    }
    if (emptyCount > 0) fenRank += String(emptyCount);
    return fenRank;
  });

  const whiteKing = board[7][4];
  const blackKing = board[0][4];
  const castling: string[] = [];
  if (whiteKing?.piece === 'king' && whiteKing.color === 'white' && !whiteKing.hasMoved) {
    if (board[7][7]?.piece === 'rook' && board[7][7].color === 'white' && !board[7][7].hasMoved) castling.push('K');
    if (board[7][0]?.piece === 'rook' && board[7][0].color === 'white' && !board[7][0].hasMoved) castling.push('Q');
  }
  if (blackKing?.piece === 'king' && blackKing.color === 'black' && !blackKing.hasMoved) {
    if (board[0][7]?.piece === 'rook' && board[0][7].color === 'black' && !board[0][7].hasMoved) castling.push('k');
    if (board[0][0]?.piece === 'rook' && board[0][0].color === 'black' && !board[0][0].hasMoved) castling.push('q');
  }

  return `${ranks.join('/')} ${currentTurn === 'white' ? 'w' : 'b'} ${castling.join('') || '-'} - 0 1`;
}

function isValidChessMove(
  board: ChessPiece[][],
  currentTurn: PlayerColor,
  fromRow: number,
  fromCol: number,
  toRow: number,
  toCol: number
): boolean {
  const from = `${String.fromCharCode(97 + fromCol)}${8 - fromRow}` as Square;
  const to = `${String.fromCharCode(97 + toCol)}${8 - toRow}` as Square;
  const game = new Chess(boardToFen(board, currentTurn));

  return game.moves({ square: from, verbose: true }).some(move => move.to === to);
}

// Добавляем функцию isPathClear
function isPathClear(
  fromRow: number,
  fromCol: number,
  toRow: number,
  toCol: number,
  board: ChessPiece[][]
): boolean {
  const rowStep = Math.sign(toRow - fromRow);
  const colStep = Math.sign(toCol - fromCol);
  let currentRow = fromRow + rowStep;
  let currentCol = fromCol + colStep;

  while (currentRow !== toRow || currentCol !== toCol) {
    if (board[currentRow][currentCol].piece) return false;
    currentRow += rowStep;
    currentCol += colStep;
  }

  return true;
}

// Добавляем функцию для проверки, не открывает ли ход шах своему королю
function moveExposesKingToCheck(
  fromRow: number,
  fromCol: number,
  toRow: number,
  toCol: number,
  color: "white" | "black",
  board: ChessPiece[][]
): boolean {
  // Создаем временную копию доски с выполненным ходом
  const tempBoard = board.map(row => [...row]);
  tempBoard[toRow][toCol] = tempBoard[fromRow][fromCol];
  tempBoard[fromRow][fromCol] = { piece: null, color: null };

  // Находим позицию своего короля
  const kingPos = getKingPosition(color, tempBoard);
  if (!kingPos) return true; // Если король не найден, считаем ход невалидным

  // Проверяем, не находится ли король под шахом после хода
  return isSquareUnderAttack(kingPos.row, kingPos.col, color, tempBoard);
}

// Обновляем функцию isValidMove
function isValidMove(
  piece: string,
  fromRow: number,
  fromCol: number,
  toRow: number,
  toCol: number,
  color: "white" | "black",
  board: ChessPiece[][]
): boolean {
  // Базовые проверки
  if (toRow < 0 || toRow > 7 || toCol < 0 || toCol > 7) return false;
  
  const deltaRow = toRow - fromRow;
  const deltaCol = toCol - fromCol;
  const absRow = Math.abs(deltaRow);
  const absCol = Math.abs(deltaCol);
  
  const targetCell = board[toRow][toCol];
  
  // Нельзя бить свою фигуру
  if (targetCell.color === color) return false;

  // Базовая проверка хода для каждой фигуры
  let basicMoveValid = false;

  switch (piece) {
    case "pawn": {
      const direction = color === "white" ? -1 : 1;
      const startRow = color === "white" ? 6 : 1;

      // Движение вперёд на 1
      if (deltaCol === 0 && deltaRow === direction && !targetCell.piece) {
        basicMoveValid = true;
      }
      // Первый ход на 2
      else if (
        deltaCol === 0 &&
        fromRow === startRow &&
        deltaRow === direction * 2 &&
        !board[fromRow + direction][fromCol].piece &&
        !targetCell.piece
      ) {
        basicMoveValid = true;
      }
      // Атака по диагонали
      else if (
        absCol === 1 &&
        deltaRow === direction &&
        targetCell.piece &&
        targetCell.color !== color
      ) {
        basicMoveValid = true;
      }
      break;
    }

    case "rook":
      if ((fromRow === toRow || fromCol === toCol) && 
          isPathClear(fromRow, fromCol, toRow, toCol, board)) {
        basicMoveValid = true;
      }
      break;

    case "bishop":
      if (absRow === absCol && 
          isPathClear(fromRow, fromCol, toRow, toCol, board)) {
        basicMoveValid = true;
      }
      break;

    case "queen":
      if ((fromRow === toRow || fromCol === toCol || absRow === absCol) && 
          isPathClear(fromRow, fromCol, toRow, toCol, board)) {
        basicMoveValid = true;
      }
      break;

    case "knight":
      if ((absRow === 2 && absCol === 1) || (absRow === 1 && absCol === 2)) {
        basicMoveValid = true;
      }
      break;

    case "king": {
      // Проверка на рокировку
      if (absRow === 0 && absCol === 2 && !board[fromRow][fromCol].hasMoved) {
        const isKingSide = toCol > fromCol;
        const rookCol = isKingSide ? 7 : 0;
        if (canCastle(fromRow, fromCol, rookCol, color, board)) {
          basicMoveValid = true;
        }
      }
      // Обычный ход короля
      else if (absRow <= 1 && absCol <= 1) {
        basicMoveValid = true;
      }
      break;
    }
  }

  if (!basicMoveValid) return false;

  // Проверяем, не открывает ли ход шах своему королю
  if (moveExposesKingToCheck(fromRow, fromCol, toRow, toCol, color, board)) {
    return false;
  }

  return true;
}

// Добавляем функцию для проверки возможности рокировки
function canCastle(
  kingRow: number,
  kingCol: number,
  rookCol: number,
  color: "white" | "black",
  board: ChessPiece[][]
): boolean {
  const king = board[kingRow][kingCol];
  const rook = board[kingRow][rookCol];

  // Проверяем, что король и ладья не двигались
  if (!king || !rook || king.hasMoved || rook.hasMoved) {
    return false;
  }

  // Проверяем, что путь между королем и ладьей свободен
  const start = Math.min(kingCol, rookCol) + 1;
  const end = Math.max(kingCol, rookCol);
  for (let col = start; col < end; col++) {
    if (board[kingRow][col].piece) {
      return false;
    }
  }

  // Проверяем, не находится ли король под шахом
  if (isSquareUnderAttack(kingRow, kingCol, color, board)) {
    return false;
  }

  // Проверяем, не проходит ли король через атакованные поля
  const direction = rookCol < kingCol ? -1 : 1;
  for (let col = kingCol + direction; col !== rookCol; col += direction) {
    if (isSquareUnderAttack(kingRow, col, color, board)) {
      return false;
    }
  }

  return true;
}

// Добавляем функцию для проверки, находится ли клетка под атакой
function isSquareUnderAttack(
  row: number,
  col: number,
  defendingColor: "white" | "black",
  board: ChessPiece[][]
): boolean {
  const attackingColor = defendingColor === "white" ? "black" : "white";
  
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const attackingPiece = board[i][j];
      if (attackingPiece.piece && attackingPiece.color === attackingColor) {
        if (isValidMove(attackingPiece.piece, i, j, row, col, attackingColor, board)) {
          return true;
        }
      }
    }
  }
  return false;
}

// Добавляем функцию для получения позиции короля
function getKingPosition(color: "white" | "black", board: ChessPiece[][]): { row: number; col: number } | null {
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      if (board[i][j].piece === "king" && board[i][j].color === color) {
        return { row: i, col: j };
      }
    }
  }
  return null;
}

// Добавляем функцию для получения атакующих фигур
function getCheckingPieces(kingColor: "white" | "black", board: ChessPiece[][]): Array<{
  piece: string;
  color: "white" | "black";
  row: number;
  col: number;
}> {
  const kingPos = getKingPosition(kingColor, board);
  if (!kingPos) return [];

  const attackingPieces = [];
  const oppositeColor = kingColor === "white" ? "black" : "white";

  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const piece = board[i][j];
      if (piece.piece && piece.color === oppositeColor) {
        if (isValidMove(piece.piece, i, j, kingPos.row, kingPos.col, oppositeColor, board)) {
          attackingPieces.push({
            piece: piece.piece,
            color: piece.color,
            row: i,
            col: j
          });
        }
      }
    }
  }
  return attackingPieces;
}

interface ChessLobbyProps {
  roomId: string;
  onBackToMain: () => void; 
}


const ChessLobby: React.FC<ChessLobbyProps> = ({ roomId, onBackToMain }) => {
  const [board, setBoard] = useState<ChessPiece[][]>(initialBoard);
  const [lastMove, setLastMove] = useState<{
    fromRow: number;
    fromCol: number;
    toRow: number;
    toCol: number;
  } | null>(null);
  const [selectedPiece, setSelectedPiece] = useState<{
    row: number;
    col: number;
    element: HTMLElement | null;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [currentTurn, setCurrentTurn] = useState<'white' | 'black'>('white');
  const [possibleMoves, setPossibleMoves] = useState<{row: number; col: number; type: 'move' | 'attack'}[]>([]);
  const [winner, setWinner] = useState<'white' | 'black' | null>(null);
  const [internalStars, setInternalStars] = useState(0);
  const [paymentPending, setPaymentPending] = useState(false);
  const [stakeAmount, setStakeAmount] = useState(10);
  const [matchTimeMs, setMatchTimeMs] = useState(DEFAULT_MATCH_TIME_MS);
  const [incrementMs, setIncrementMs] = useState(0);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [opponentJoined, setOpponentJoined] = useState(false);
  const [opponentDisconnected, setOpponentDisconnected] = useState(false);
  const [opponentName, setOpponentName] = useState<string>('Соперник');
  const [matchedViaSearch, setMatchedViaSearch] = useState(false);
  const [matchStarted, setMatchStarted] = useState(false);
  const [positionReady, setPositionReady] = useState(false);
  const [positionError, setPositionError] = useState<string | null>(null);
  const [serverClock, setServerClock] = useState<ServerClock | null>(null);
  const [clockReceivedAt, setClockReceivedAt] = useState(0);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [endReason, setEndReason] = useState<'checkmate' | 'timeout'>('checkmate');
  const [prizeAmount, setPrizeAmount] = useState(15);
  const [promotion, setPromotion] = useState<{
    fromRow: number;
    fromCol: number;
    toRow: number;
    toCol: number;
    color: 'white' | 'black';
  } | null>(null);
  const [rulesOnboarding, setRulesOnboarding] = useState(() => {
    try {
      return !localStorage.getItem('chess_rules_seen');
    } catch (_error) {
      return true;
    }
  });
  const [rulesOpen, setRulesOpen] = useState(() => {
    try {
      return !localStorage.getItem('chess_rules_seen');
    } catch (_error) {
      return true;
    }
  });

  // Сетевое взаимодействие
  // const [roomId, setRoomId] = useState<string>('');
  const [selfColor, setSelfColor] = useState<PlayerColor>('white');
  const selfColorRef = useRef<PlayerColor>('white');
  const lobbyRef = useRef<LobbyClient | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const opponentDisconnectedRef = useRef(false);
  const matchedViaSearchRef = useRef(false);
  const pendingLocalMoveRef = useRef(false);
  const [inviteUrl, setInviteUrl] = useState<string>('');
  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const applyRemoteMoveRef = useRef<((payload: MovePayload) => void) | null>(null);

  // Инициализация Telegram API
  const telegram = useTelegram();
  const {
    isInitialized,
    isTelegramApp,
    backgroundColor,
    textColor,
    setBackgroundColor,
    setTextColor,
    expand,
    hideMainButton,
    showBackButton,
    hideBackButton,
  } = telegram;
  const selfName = telegram.user?.username
    ? `@${telegram.user.username}`
    : telegram.user?.first_name || 'Игрок';

  const refreshInternalBalance = useCallback(async () => {
    const userId = telegram.user?.id;
    if (!userId) return;

    let apiBase = (import.meta as any).env?.VITE_API_BASE?.trim();
    if (!apiBase && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      apiBase = 'http://localhost:3000';
    }
    if (!apiBase) return;

    try {
      const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/balance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, initData: telegram.initData }),
      });
      if (!response.ok) throw new Error(`Balance request failed: ${response.status}`);
      const data: { balance: number } = await response.json();
      setInternalStars(data.balance);
    } catch (error) {
      console.error('Не удалось загрузить баланс внутренних Stars:', error);
    }
  }, [telegram.initData, telegram.user?.id]);

  useEffect(() => {
    void refreshInternalBalance();
  }, [refreshInternalBalance]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setClockNow(performance.now()), 250);
    return () => window.clearInterval(intervalId);
  }, []);

  const remainingTime = (color: PlayerColor): number => {
    if (!serverClock) return DEFAULT_MATCH_TIME_MS;
    const storedTime = color === 'white' ? serverClock.whiteTimeMs : serverClock.blackTimeMs;
    if (!serverClock.started || serverClock.status !== 'active' || serverClock.currentTurn !== color
      || !serverClock.turnStartedAt) return storedTime;
    const elapsedAtSnapshot = Math.max(0, serverClock.serverTime - new Date(serverClock.turnStartedAt).getTime());
    return Math.max(0, storedTime - elapsedAtSnapshot - (clockNow - clockReceivedAt));
  };

  // Настройка Telegram приложения
  useEffect(() => {
    if (isInitialized && isTelegramApp) {
      // Устанавливаем цвета в соответствии с темой Telegram
      setBackgroundColor(backgroundColor);
      setTextColor(textColor);

      expand();
      
      // // Показываем главную кнопку для новой игры
      // telegram.showMainButton('Новая игра', () => {
      //   window.location.reload();
      // });
      hideMainButton();
      
      // Показываем кнопку "Назад"
      showBackButton(onBackToMain);
      
      console.log('Telegram Web App настроен');
    }

    return () => {
      if (isTelegramApp) {
        hideBackButton(); // Скрываем кнопку "Назад" и удаляем ее обработчик
      }
    };
  }, [
    isInitialized,
    isTelegramApp,
    backgroundColor,
    textColor,
    setBackgroundColor,
    setTextColor,
    expand,
    hideMainButton,
    showBackButton,
    hideBackButton,
    onBackToMain,
  ]);

  // Восстановление состояния партии по истории событий
  const restoreGameState = useCallback(async (roomId: string): Promise<string> => {
    // Определяем базу API
    let apiBase = (import.meta as any).env?.VITE_API_BASE?.trim();
    if (!apiBase && typeof window !== 'undefined') {
      const host = window.location.hostname;
      if (host === 'localhost' || host === '127.0.0.1') {
        apiBase = 'http://localhost:3000';
      }
    }
    if (!apiBase) throw new Error('Не удалось определить адрес сервера игры.');
    const res = await fetch(`${apiBase.replace(/\/$/, '')}/rooms/${encodeURIComponent(roomId)}/events`);
    if (!res.ok) throw new Error(`Не удалось загрузить позицию: ${res.status}`);
    const data: {
      events: Array<{
        id: string;
        message: {
          type: string;
          payload?: {
            fromRow?: number;
            fromCol?: number;
            toRow?: number;
            toCol?: number;
            promotion?: 'queen' | 'rook' | 'bishop' | 'knight';
            winner?: PlayerColor;
            reason?: 'checkmate' | 'timeout';
            prize?: number;
          };
        };
      }>;
      clock?: ServerClock;
    } = await res.json();
    if (data.clock) {
      setServerClock(data.clock);
      setClockReceivedAt(performance.now());
      setMatchStarted(data.clock.started);
      setCurrentTurn(data.clock.currentTurn);
      setStakeAmount(data.clock.stake);
      setPrizeAmount(data.clock.prize);
      setMatchTimeMs(data.clock.matchTimeMs);
      setIncrementMs(data.clock.incrementMs);
      setOpponentJoined(data.clock.playersJoined ?? false);
      setMatchedViaSearch(data.clock.matchedViaSearch ?? false);
      matchedViaSearchRef.current = data.clock.matchedViaSearch ?? false;
      if (data.clock.playerNames && telegram.user?.id) {
        setOpponentName(selfColorRef.current === 'white'
          ? data.clock.playerNames.black || 'Соперник'
          : data.clock.playerNames.white || 'Соперник');
      }
    }

    let curBoard: ChessPiece[][] = initialBoard.map(row => row.map(cell => ({ ...cell })));
    let curTurn: PlayerColor = 'white';
    if (data.clock?.positionFen) {
      const restored = boardFromFen(data.clock.positionFen);
      curBoard = restored.board;
      curTurn = restored.currentTurn;
    }
    let gameWinner: 'white' | 'black' | null = null;
    let restoredEndReason: 'checkmate' | 'timeout' = 'checkmate';
    let restoredPrize = 15;
    for (const evt of data.events) {
      const msg = evt.message;
      if (msg.type === 'move' && msg.payload) {
        const { fromRow, fromCol, toRow, toCol } = msg.payload;
        if (typeof fromRow === 'number' && typeof fromCol === 'number'
          && typeof toRow === 'number' && typeof toCol === 'number'
          && [fromRow, fromCol, toRow, toCol].every((value) => Number.isInteger(value) && value >= 0 && value <= 7)) {
          setLastMove({ fromRow, fromCol, toRow, toCol });
        }
      }
      if (msg.type === 'move' && !data.clock?.positionFen && msg.payload) {
        const { fromRow, fromCol, toRow, toCol, promotion } = msg.payload;
        if (typeof fromRow !== 'number' || typeof fromCol !== 'number'
          || typeof toRow !== 'number' || typeof toCol !== 'number'
          || ![fromRow, fromCol, toRow, toCol].every(Number.isInteger)
          || fromRow < 0 || fromRow > 7 || fromCol < 0 || fromCol > 7
          || toRow < 0 || toRow > 7 || toCol < 0 || toCol > 7) continue;
        const mover = curBoard[fromRow][fromCol];
        if (!mover.piece) continue;
        if (mover.piece === 'king' && Math.abs(toCol - fromCol) === 2) {
          curBoard[toRow][toCol] = mover;
          curBoard[fromRow][fromCol] = { piece: null, color: null };
          const isKingSide = toCol > fromCol;
          const rookFromCol = isKingSide ? 7 : 0;
          const rookToCol = isKingSide ? toCol - 1 : toCol + 1;
          curBoard[toRow][rookToCol] = curBoard[fromRow][rookFromCol];
          curBoard[fromRow][rookFromCol] = { piece: null, color: null };
          if (curBoard[toRow][rookToCol]) curBoard[toRow][rookToCol].hasMoved = true;
          if (curBoard[toRow][toCol]) curBoard[toRow][toCol].hasMoved = true;
        } else {
          curBoard[toRow][toCol] = mover;
          curBoard[fromRow][fromCol] = { piece: null, color: null };
          if (promotion && mover.piece === 'pawn') {
            curBoard[toRow][toCol] = { piece: promotion, color: mover.color };
          }
          if (curBoard[toRow][toCol].piece === 'king' || curBoard[toRow][toCol].piece === 'rook') {
            curBoard[toRow][toCol].hasMoved = true;
          }
        }
        curTurn = curTurn === 'white' ? 'black' : 'white';
      } else if (msg.type === 'game_end' && msg.payload?.winner) {
        gameWinner = msg.payload.winner;
        restoredEndReason = msg.payload.reason ?? 'checkmate';
        restoredPrize = msg.payload.prize ?? 15;
      }
    }
    setBoard(curBoard.map(row => row.map(cell => ({ ...cell }))));
    setCurrentTurn(data.clock?.positionFen ? curTurn : data.clock?.currentTurn ?? curTurn);
    if (gameWinner) {
      setWinner(gameWinner);
      setEndReason(restoredEndReason);
      setPrizeAmount(restoredPrize);
    }
    return data.events[data.events.length - 1]?.id ?? '';
  }, []);

  const saveTimeSettings = useCallback(async (nextMatchTimeMs: number, nextIncrementMs: number) => {
    if (!telegram.user?.id) {
      setSettingsError('Не удалось определить пользователя Telegram.');
      return;
    }
    const apiBase = (import.meta as any).env?.VITE_API_BASE?.trim()
      || (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? 'http://localhost:3000' : '');
    if (!apiBase) {
      setSettingsError('Не удалось определить адрес сервера настроек.');
      return;
    }

    setSettingsSaving(true);
    setSettingsError(null);
    try {
      const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/matches/${encodeURIComponent(roomId)}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: String(telegram.user.id),
          initData: telegram.initData,
          matchTimeMs: nextMatchTimeMs,
          incrementMs: nextIncrementMs,
        }),
      });
      const data: { matchTimeMs: number; incrementMs: number; error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || `Settings update failed: ${response.status}`);
      setMatchTimeMs(data.matchTimeMs);
      setIncrementMs(data.incrementMs);
    } catch (error) {
      console.error('Не удалось сохранить настройки времени:', error);
      setSettingsError('Не удалось сохранить настройки времени. Попробуйте ещё раз.');
    } finally {
      setSettingsSaving(false);
    }
  }, [roomId, telegram.initData, telegram.user?.id]);

  const startMatch = useCallback(async () => {
    if (!telegram.user?.id) return;
    const apiBase = (import.meta as any).env?.VITE_API_BASE?.trim()
      || (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? 'http://localhost:3000' : '');
    if (!apiBase) return;

    try {
      const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/matches/${encodeURIComponent(roomId)}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: String(telegram.user.id), initData: telegram.initData }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          telegram.showAlert('Оба игрока должны иметь не менее 10 внутренних звёзд.');
          return;
        }
        throw new Error(data.error || `Match start failed: ${response.status}`);
      }
      if (typeof data.stake === 'number') {
        setStakeAmount(data.stake);
        setPrizeAmount(Math.round(data.stake * 1.5));
      }
      if (typeof data.matchTimeMs === 'number') setMatchTimeMs(data.matchTimeMs);
      if (typeof data.incrementMs === 'number') setIncrementMs(data.incrementMs);
      setMatchStarted(true);
      void trackAnalyticsEvent({
        apiBase,
        userId: String(telegram.user.id),
        initData: telegram.initData,
        name: 'match_started',
        roomId,
      });
      await refreshInternalBalance();
    } catch (error) {
      console.error('Не удалось начать матч:', error);
      telegram.showAlert('Не удалось начать матч. Попробуйте ещё раз.');
    }
  }, [refreshInternalBalance, roomId, telegram.initData, telegram.showAlert, telegram.user?.id]);

  const waitForPayment = useCallback(async (payload: string, apiBase: string) => {
    setPaymentPending(true);
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/payments/stars/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload, userId: String(telegram.user?.id), initData: telegram.initData }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Payment status failed: ${response.status}`);
        if (result.confirmed) {
          setInternalStars(result.balance);
          void trackAnalyticsEvent({
            apiBase,
            userId: String(telegram.user?.id),
            initData: telegram.initData,
            name: 'payment_confirmed',
            roomId,
            params: { payload },
          });
          await startMatch();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      telegram.showAlert('Telegram ещё подтверждает платёж. Баланс не потерян; через несколько секунд проверьте ставку ещё раз.');
    } catch (error) {
      console.error('Ошибка проверки оплаты:', error);
      telegram.showAlert('Оплата ещё подтверждается. Через несколько секунд проверьте ставку снова.');
    } finally {
      setPaymentPending(false);
    }
  }, [startMatch, telegram.initData, telegram.showAlert, telegram.user?.id]);

  const requestStakeInvoice = useCallback(async () => {
    if (!telegram.isTelegramApp || !telegram.user?.id) return;

    let apiBase = (import.meta as any).env?.VITE_API_BASE?.trim();
    if (!apiBase && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      apiBase = 'http://localhost:3000';
    }
    if (!apiBase) {
      telegram.showAlert('Не удалось определить адрес сервера оплаты.');
      return;
    }

    try {
      const response = await fetch(`${apiBase.replace(/\/$/, '')}/api/payments/stars/invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          userId: String(telegram.user.id),
          initData: telegram.initData,
        }),
      });
      if (!response.ok) throw new Error(`Invoice request failed: ${response.status}`);

      const { invoiceUrl, payload, funded, balance, amount } = await response.json();
      if (typeof balance === 'number') setInternalStars(balance);
      if (typeof amount === 'number') setStakeAmount(amount);
      if (funded) {
        await startMatch();
        return;
      }
      if (typeof invoiceUrl !== 'string' || typeof payload !== 'string') {
        throw new Error('Invoice data is missing');
      }

      telegram.openInvoice(invoiceUrl, (status) => {
        if (status === 'cancelled') {
          setPaymentPending(false);
          return;
        }
        if (status === 'failed') {
          setPaymentPending(false);
          telegram.showAlert('Telegram не завершил оплату. Повторите попытку.');
          return;
        }
        if (status === 'paid' || status === 'pending') void waitForPayment(payload, apiBase);
      });
    } catch (error) {
      console.error('Не удалось создать счёт Telegram Stars:', error);
      telegram.showAlert('Не удалось создать пополнение внутреннего баланса.');
    }
  }, [roomId, startMatch, telegram.initData, telegram.isTelegramApp, telegram.openInvoice, telegram.showAlert, telegram.user?.id, waitForPayment]);

  // Инициализация лобби/комнаты
  useEffect(() => {
    if (!telegram.isInitialized || !roomId) return;
    setOpponentJoined(false);
    setOpponentDisconnected(false);
    opponentDisconnectedRef.current = false;
    setWinner(null);
    setMatchStarted(false);
    setMatchedViaSearch(false);
    matchedViaSearchRef.current = false;
    setServerClock(null);
    setPositionReady(false);
    setPositionError(null);
    setBoard(initialBoard.map(row => row.map(cell => ({ ...cell }))));
    setMatchTimeMs(DEFAULT_MATCH_TIME_MS);
    setIncrementMs(0);
    setSettingsError(null);
    let cancelled = false;
    const initializeLobby = async () => {
      try {
        const initialEventId = await restoreGameState(roomId);
        if (cancelled) return;

        const meId = String(telegram.user?.id ?? (typeof crypto !== 'undefined' ? crypto.randomUUID() : Math.random().toString(36).slice(2)));
        selfIdRef.current = meId;
        const meName = telegram.user?.username || telegram.user?.first_name || 'Player';

        // Если мы зашли по приглашению (есть start_param) — будем играть чёрными, иначе белыми
        const color: PlayerColor = telegram.startParam === roomId ? 'black' : 'white';
        selfColorRef.current = color;
        setSelfColor(color);

        if (lobbyRef.current) lobbyRef.current.dispose();
        lobbyRef.current = new LobbyClient({
          roomId,
          self: { userId: meId, displayName: meName },
          selfColor: color,
          initialEventId,
          initData: telegram.initData,
          events: {
            onOpponentJoined: (opponent) => {
              opponentDisconnectedRef.current = false;
              setOpponentDisconnected(false);
              setOpponentJoined(true);
              setOpponentName(opponent.displayName);
            },
            onOpponentLeft: () => {
              opponentDisconnectedRef.current = true;
              setOpponentDisconnected(true);
              setOpponentJoined(false);
            },
            onSelfColor: (assignedColor) => {
              selfColorRef.current = assignedColor;
              setSelfColor(assignedColor);
            },
            onMove: (_opponent, payload) => {
              applyRemoteMoveRef.current?.(payload);
            },
            onClock: (clock) => {
              setServerClock(clock);
              setClockReceivedAt(performance.now());
              setOpponentJoined((clock.playersJoined ?? false) && !opponentDisconnectedRef.current);
              setStakeAmount(clock.stake);
              setPrizeAmount(clock.prize);
              setMatchTimeMs(clock.matchTimeMs);
              setIncrementMs(clock.incrementMs);
              setMatchedViaSearch(clock.matchedViaSearch ?? false);
              matchedViaSearchRef.current = clock.matchedViaSearch ?? false;
              if (clock.matchedViaSearch) setInviteUrl('');
              if (clock.playerNames) {
                setOpponentName(selfColorRef.current === 'white'
                  ? clock.playerNames.black || 'Соперник'
                  : clock.playerNames.white || 'Соперник');
              }
              if (clock.started) {
                setMatchStarted(true);
                if (!pendingLocalMoveRef.current) {
                  setCurrentTurn(clock.currentTurn);
                }
                if (clock.positionFen && !pendingLocalMoveRef.current) {
                  try {
                    const restored = boardFromFen(clock.positionFen);
                    setBoard(restored.board.map(row => row.map(cell => ({ ...cell }))));
                    setCurrentTurn(restored.currentTurn);
                  } catch (error) {
                    console.error('Не удалось синхронизировать позицию шахматной доски:', error);
                  }
                }
              }
            },
            onMatchStarted: () => {
              setMatchStarted(true);
              void refreshInternalBalance();
            },
            onGameEnd: (winningColor, reason, prize) => {
              setWinner(winningColor);
              setEndReason(reason);
              setPrizeAmount(prize);
              void refreshInternalBalance();
              void trackAnalyticsEvent({
                apiBase: (import.meta as any).env?.VITE_API_BASE?.trim()
                  || (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
                    ? 'http://localhost:3000'
                    : ''),
                userId: String(telegram.user?.id),
                initData: telegram.initData,
                name: 'game_finished',
                roomId,
                params: { winner: winningColor, reason, prize },
              });
            },
          },
        });

        const botUsername = (import.meta as any).env?.VITE_TG_BOT_USERNAME || '';
        const deepLink = botUsername
          ? `https://t.me/${botUsername}?startapp=${roomId}`
          : `${window.location.origin}?room=${roomId}`;
        setInviteUrl(matchedViaSearchRef.current ? '' : deepLink);
        setPositionReady(true);
      } catch (error) {
        if (cancelled) return;
        console.error('Не удалось восстановить позицию партии:', error);
        setPositionError('Не удалось загрузить позицию партии. Проверьте соединение и попробуйте ещё раз.');
      }
    };
    void initializeLobby();

    return () => {
      cancelled = true;
      lobbyRef.current?.dispose();
      lobbyRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telegram.isInitialized, telegram.initData, roomId, telegram.startParam, restoreGameState, refreshInternalBalance, telegram.isTelegramApp, telegram.showAlert]);

  // Функция для обработки победы
  const handleWin = useCallback((_winner: 'white' | 'black') => {}, []);

  // Добавляем функцию проверки на мат
  const isCheckmate = useCallback((color: 'white' | 'black'): boolean => {
    const kingPos = getKingPosition(color, board);
    if (!kingPos) return false;

    // Проверяем, находится ли король под шахом
    const checkingPieces = getCheckingPieces(color, board);
    if (checkingPieces.length === 0) return false; // Нет шаха - нет мата

    // Проверяем все возможные ходы всех фигур
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = board[row][col];
        if (piece.piece && piece.color === color) {
          // Для каждой фигуры проверяем все возможные ходы
          for (let i = 0; i < 8; i++) {
            for (let j = 0; j < 8; j++) {
              if (isValidMove(piece.piece, row, col, i, j, color, board)) {
                // Пробуем сделать ход и проверяем, спасает ли он от шаха
                const tempBoard = board.map(row => [...row]);
                tempBoard[i][j] = tempBoard[row][col];
                tempBoard[row][col] = { piece: null, color: null };

                const kingPosAfterMove = piece.piece === 'king' 
                  ? { row: i, col: j }
                  : kingPos;

                // Проверяем, остается ли король под шахом после этого хода
                if (!isSquareUnderAttack(kingPosAfterMove.row, kingPosAfterMove.col, color, tempBoard)) {
                  return false; // Нашелся ход, спасающий от шаха
                }
              }
            }
          }
        }
      }
    }

    return true; // Не нашлось ходов, спасающих от шаха
  }, [board]);

  const showPossibleMoves = useCallback((row: number, col: number, _piece: string, color: 'white' | 'black') => {
    const moves: {row: number; col: number; type: 'move' | 'attack'}[] = [];
    if (board[row][col].color !== color) {
      setPossibleMoves(moves);
      return;
    }

    const game = new Chess(boardToFen(board, color));
    const from = `${String.fromCharCode(97 + col)}${8 - row}` as Square;
    for (const move of game.moves({ square: from, verbose: true })) {
      const toCol = move.to.charCodeAt(0) - 97;
      const toRow = 8 - Number(move.to[1]);
      moves.push({
        row: toRow,
        col: toCol,
        type: move.captured ? 'attack' : 'move',
      });
    }

    setPossibleMoves(moves);
  }, [board, currentTurn]);

  const clearPossibleMoves = useCallback(() => {
    setPossibleMoves([]);
  }, []);

  const settleLocalMove = useCallback((
    request: Promise<unknown> | undefined,
    previousBoard: ChessPiece[][],
    previousTurn: PlayerColor
  ) => {
    if (!request) {
      pendingLocalMoveRef.current = false;
      return;
    }

    pendingLocalMoveRef.current = true;
    void request.then((result) => {
      if (typeof result === 'object' && result && 'fen' in result && typeof result.fen === 'string') {
        try {
          const restored = boardFromFen(result.fen);
          setBoard(restored.board.map(row => row.map(cell => ({ ...cell }))));
          setCurrentTurn(restored.currentTurn);
        } catch (error) {
          console.error('Не удалось применить подтверждённую позицию хода:', error);
        }
      }
    }).catch(() => {
      setBoard(previousBoard.map(row => row.map(cell => ({ ...cell }))));
      setCurrentTurn(previousTurn);
    }).finally(() => {
      pendingLocalMoveRef.current = false;
    });
  }, []);

  const handlePromote = useCallback((newPiece: 'queen' | 'rook' | 'bishop' | 'knight') => {
    if (!promotion) return;
    const { fromRow, fromCol, toRow, toCol, color } = promotion;

    const promotedBoard = board.map(r => [...r]);
    promotedBoard[toRow][toCol] = { piece: newPiece, color };
    setLastMove({ fromRow, fromCol, toRow, toCol });
    setBoard(promotedBoard);
    const previousBoard = board.map(row => row.map(cell => ({ ...cell })));
    previousBoard[fromRow][fromCol] = { piece: 'pawn', color };
    previousBoard[toRow][toCol] = { piece: null, color: null };

    const nextTurn = color === 'white' ? 'black' : 'white';
    setCurrentTurn(nextTurn);
    if (isCheckmate(nextTurn)) {
      handleWin(color);
    }

    // Отправляем информацию о превращении с корректными координатами хода
    const moveRequest = lobbyRef.current?.sendMove({
      fromRow,
      fromCol,
      toRow,
      toCol,
      promotion: newPiece,
    });
    settleLocalMove(moveRequest, previousBoard, color);

    setPromotion(null);
  }, [promotion, board, isCheckmate, handleWin, settleLocalMove]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLImageElement>, row: number, col: number) => {
    if (pendingLocalMoveRef.current || !matchStarted || winner || promotion) return;
    const piece = board[row][col];
    if (!piece.piece || piece.color !== currentTurn || piece.color !== selfColor) return;
    
    const element = e.currentTarget;
    const rect = element.getBoundingClientRect();
    
    // Вычисляем смещение клика от левого верхнего угла фигуры
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    
    // Показываем возможные ходы
    showPossibleMoves(row, col, piece.piece, piece.color);
    
    // Сохраняем начальную позицию, элемент и смещения
    setSelectedPiece({ row, col, element, offsetX, offsetY });

    // Добавляем стили для перетаскивания
    element.style.position = 'fixed';
    element.style.zIndex = '1000';
    element.style.pointerEvents = 'none';
    element.style.width = '50px';
    element.style.height = '50px';
    
    // Адаптируем размер для разных экранов
    if (window.innerWidth >= 1024) { // lg
      element.style.width = '80px';
      element.style.height = '80px';
    } else if (window.innerWidth >= 768) { // md
      element.style.width = '67px';
      element.style.height = '67px';
    }
    
    // Позиционируем фигуру, учитывая точку захвата
    element.style.left = `${e.clientX - offsetX}px`;
    element.style.top = `${e.clientY - offsetY}px`;
  }, [board, currentTurn, selfColor, matchStarted, winner, promotion, showPossibleMoves]);

  const handleMouseUp = useCallback((e: React.MouseEvent<HTMLImageElement>) => {
    if (pendingLocalMoveRef.current || !selectedPiece || !selectedPiece.element) return;

    clearPossibleMoves();

    const element = document.elementFromPoint(e.clientX, e.clientY);
    const cell = element?.closest('[data-row]');
    
    selectedPiece.element.style.position = '';
    selectedPiece.element.style.zIndex = '';
    selectedPiece.element.style.pointerEvents = '';
    selectedPiece.element.style.width = '';
    selectedPiece.element.style.height = '';
    selectedPiece.element.style.left = '';
    selectedPiece.element.style.top = '';
    
    if (cell) {
      const newRow = parseInt(cell.getAttribute('data-row') || '');
      const newCol = parseInt(cell.getAttribute('data-col') || '');
      
      if (!isNaN(newRow) && !isNaN(newCol)) {
        if (isValidChessMove(
          board,
          currentTurn,
          selectedPiece.row,
          selectedPiece.col,
          newRow,
          newCol
        )) {
          // Обновление доски
          const newBoard = board.map(row => row.map(cell => ({ ...cell })));
          newBoard[newRow][newCol] = board[selectedPiece.row][selectedPiece.col];
          newBoard[selectedPiece.row][selectedPiece.col] = { piece: null, color: null };
          if (board[selectedPiece.row][selectedPiece.col].piece === 'king' &&
              Math.abs(newCol - selectedPiece.col) === 2) {
            const isKingSide = newCol > selectedPiece.col;
            const rookFromCol = isKingSide ? 7 : 0;
            const rookToCol = isKingSide ? newCol - 1 : newCol + 1;
            newBoard[newRow][rookToCol] = newBoard[newRow][rookFromCol];
            newBoard[newRow][rookToCol].hasMoved = true;
            newBoard[newRow][rookFromCol] = { piece: null, color: null };
          }
          
          // Превращение пешки
          const movedPiece = newBoard[newRow][newCol];
          if (movedPiece.piece === 'pawn') {
            const lastRank = movedPiece.color === 'white' ? 0 : 7;
            if (newRow === lastRank) {
              setBoard(newBoard);
              setPromotion({ fromRow: selectedPiece.row, fromCol: selectedPiece.col, toRow: newRow, toCol: newCol, color: movedPiece.color! });
              setSelectedPiece(null);
              return;
            }
          }

          if (newBoard[newRow][newCol].piece === 'king' || 
              newBoard[newRow][newCol].piece === 'rook') {
            newBoard[newRow][newCol].hasMoved = true;
          }
          
          setBoard(newBoard);
          
          // Меняем ход и проверяем на мат
          const nextTurn = currentTurn === 'white' ? 'black' : 'white';
          setCurrentTurn(nextTurn);
          
          // Проверяем, не поставлен ли мат следующему игроку
          if (isCheckmate(nextTurn)) {
            handleWin(currentTurn);
          }

          // Отправляем ход сопернику
          const previousBoard = board.map(row => row.map(cell => ({ ...cell })));
          const previousTurn = currentTurn;
          const moveRequest = lobbyRef.current?.sendMove({
            fromRow: selectedPiece.row,
            fromCol: selectedPiece.col,
            toRow: newRow,
            toCol: newCol,
          });
          settleLocalMove(moveRequest, previousBoard, previousTurn);
        }
      }
    }
    
    setSelectedPiece(null);
  }, [selectedPiece, board, currentTurn, isCheckmate, clearPossibleMoves, settleLocalMove]);

  // Добавляем обработчик для глобального mouse move
  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (selectedPiece && selectedPiece.element) {
        selectedPiece.element.style.left = `${e.clientX - selectedPiece.offsetX}px`;
        selectedPiece.element.style.top = `${e.clientY - selectedPiece.offsetY}px`;
      }
    };

    const handleGlobalMouseUp = (e: MouseEvent) => {
      if (selectedPiece && selectedPiece.element) {
        handleMouseUp(e as unknown as React.MouseEvent<HTMLImageElement>);
      }
    };

    document.addEventListener('mousemove', handleGlobalMouseMove);
    document.addEventListener('mouseup', handleGlobalMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, [selectedPiece, handleMouseUp]);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLImageElement>, row: number, col: number) => {
    if (pendingLocalMoveRef.current || !matchStarted || winner || promotion) return;
    const piece = board[row][col];
    if (!piece.piece || piece.color !== currentTurn || piece.color !== selfColor) return;
    
    const touch = e.touches[0];
    const element = e.currentTarget;
    const rect = element.getBoundingClientRect();
    
    // Вычисляем смещение точки касания от левого верхнего угла фигуры
    const offsetX = touch.clientX - rect.left;
    const offsetY = touch.clientY - rect.top;
    
    // Показываем возможные ходы
    showPossibleMoves(row, col, piece.piece, piece.color);
    
    // Сохраняем начальную позицию, элемент и смещения
    setSelectedPiece({ row, col, element, offsetX, offsetY });

    // Добавляем стили для перетаскивания
    element.style.position = 'fixed';
    element.style.zIndex = '1000';
    element.style.pointerEvents = 'none';
    element.style.width = '50px';
    element.style.height = '50px';
    
    // Адаптируем размер для разных экранов
    if (window.innerWidth >= 1024) { // lg
      element.style.width = '80px';
      element.style.height = '80px';
    } else if (window.innerWidth >= 768) { // md
      element.style.width = '67px';
      element.style.height = '67px';
    }
    
    // Позиционируем фигуру, учитывая точку захвата
    element.style.left = `${touch.clientX - offsetX}px`;
    element.style.top = `${touch.clientY - offsetY}px`;
  }, [board, currentTurn, selfColor, matchStarted, winner, promotion, showPossibleMoves]);

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLImageElement>) => {
    e.preventDefault();
    if (!selectedPiece || !selectedPiece.element) return;
    
    const touch = e.touches[0];
    
    // Обновляем позицию, сохраняя точку захвата
    selectedPiece.element.style.left = `${touch.clientX - selectedPiece.offsetX}px`;
    selectedPiece.element.style.top = `${touch.clientY - selectedPiece.offsetY}px`;
  }, [selectedPiece]);

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLImageElement>) => {
    e.preventDefault();
    if (pendingLocalMoveRef.current || !selectedPiece || !selectedPiece.element) return;

    clearPossibleMoves();

    const touch = e.changedTouches[0];
    const element = document.elementFromPoint(touch.clientX, touch.clientY);
    const cell = element?.closest('[data-row]');
    
    selectedPiece.element.style.position = '';
    selectedPiece.element.style.zIndex = '';
    selectedPiece.element.style.pointerEvents = '';
    selectedPiece.element.style.width = '';
    selectedPiece.element.style.height = '';
    selectedPiece.element.style.left = '';
    selectedPiece.element.style.top = '';
    
    if (cell) {
      const newRow = parseInt(cell.getAttribute('data-row') || '');
      const newCol = parseInt(cell.getAttribute('data-col') || '');
      
      if (!isNaN(newRow) && !isNaN(newCol)) {
        if (isValidChessMove(
          board,
          currentTurn,
          selectedPiece.row,
          selectedPiece.col,
          newRow,
          newCol
        )) {
          // Обновление доски
          const newBoard = board.map(row => row.map(cell => ({ ...cell })));
          newBoard[newRow][newCol] = board[selectedPiece.row][selectedPiece.col];
          newBoard[selectedPiece.row][selectedPiece.col] = { piece: null, color: null };
          if (board[selectedPiece.row][selectedPiece.col].piece === 'king' &&
              Math.abs(newCol - selectedPiece.col) === 2) {
            const isKingSide = newCol > selectedPiece.col;
            const rookFromCol = isKingSide ? 7 : 0;
            const rookToCol = isKingSide ? newCol - 1 : newCol + 1;
            newBoard[newRow][rookToCol] = newBoard[newRow][rookFromCol];
            newBoard[newRow][rookToCol].hasMoved = true;
            newBoard[newRow][rookFromCol] = { piece: null, color: null };
          }
          
          // Превращение пешки
          const movedPiece = newBoard[newRow][newCol];
          if (movedPiece.piece === 'pawn') {
            const lastRank = movedPiece.color === 'white' ? 0 : 7;
            if (newRow === lastRank) {
              setBoard(newBoard);
              setPromotion({ fromRow: selectedPiece.row, fromCol: selectedPiece.col, toRow: newRow, toCol: newCol, color: movedPiece.color! });
              setSelectedPiece(null);
              return;
            }
          }

          if (newBoard[newRow][newCol].piece === 'king' || 
              newBoard[newRow][newCol].piece === 'rook') {
            newBoard[newRow][newCol].hasMoved = true;
          }
          
          setBoard(newBoard);
          
          // Меняем ход и проверяем на мат
          const nextTurn = currentTurn === 'white' ? 'black' : 'white';
          setCurrentTurn(nextTurn);
          
          // Проверяем, не поставлен ли мат следующему игроку
          if (isCheckmate(nextTurn)) {
            handleWin(currentTurn);
          }

          // Отправляем ход сопернику
          const previousBoard = board.map(row => row.map(cell => ({ ...cell })));
          const previousTurn = currentTurn;
          const moveRequest = lobbyRef.current?.sendMove({
            fromRow: selectedPiece.row,
            fromCol: selectedPiece.col,
            toRow: newRow,
            toCol: newCol,
          });
          settleLocalMove(moveRequest, previousBoard, previousTurn);
        }
      }
    }
    
    setSelectedPiece(null);
  }, [selectedPiece, board, currentTurn, isCheckmate, clearPossibleMoves, settleLocalMove]);

  // Рокировка (перестановка ладьи при ходе короля на 2 клетки)
  function handleCastling(fromRow: number, fromCol: number, toRow: number, toCol: number) {
    const isKingSide = toCol > fromCol;
    const rookFromCol = isKingSide ? 7 : 0;
    const rookToCol = isKingSide ? toCol - 1 : toCol + 1;
    
    const newBoard = [...board];
    newBoard[toRow][rookToCol] = board[fromRow][rookFromCol];
    newBoard[fromRow][rookFromCol] = { piece: null, color: null };
    newBoard[toRow][rookToCol].hasMoved = true;
    setBoard(newBoard);
  }

  // Применение хода, полученного по сети
  const applyRemoteMove = useCallback((payload: MovePayload) => {
    const { fromRow, fromCol, toRow, toCol, promotion: promo } = payload;
    const mover = board[fromRow][fromCol];
    if (!mover.piece) return;
    const color = mover.color as 'white' | 'black';
    if (!isValidChessMove(board, color, fromRow, fromCol, toRow, toCol)) return;

    const newBoard = board.map(row => row.map(cell => ({ ...cell })));
    newBoard[toRow][toCol] = newBoard[fromRow][fromCol];
    newBoard[fromRow][fromCol] = { piece: null, color: null };

    if (mover.piece === 'king' && Math.abs(toCol - fromCol) === 2) {
      const isKingSide = toCol > fromCol;
      const rookFromCol = isKingSide ? 7 : 0;
      const rookToCol = isKingSide ? toCol - 1 : toCol + 1;
      newBoard[toRow][rookToCol] = newBoard[toRow][rookFromCol];
      newBoard[toRow][rookToCol].hasMoved = true;
      newBoard[toRow][rookFromCol] = { piece: null, color: null };
    }

    // Превращение пешки (если передано в payload)
    if (promo && newBoard[toRow][toCol].piece === 'pawn') {
      newBoard[toRow][toCol] = { piece: promo, color };
    }

    if (newBoard[toRow][toCol].piece === 'king' || newBoard[toRow][toCol].piece === 'rook') {
      newBoard[toRow][toCol].hasMoved = true;
    }

    setBoard(newBoard);

    const nextTurn = currentTurn === 'white' ? 'black' : 'white';
    setCurrentTurn(nextTurn);
    if (isCheckmate(nextTurn)) {
      handleWin(currentTurn);
    }
  }, [board, currentTurn, handleCastling, isCheckmate, handleWin]);

  // Храним актуальный обработчик применения удалённого хода
  useEffect(() => {
    applyRemoteMoveRef.current = applyRemoteMove;
  }, [applyRemoteMove]);

  const renderCell = (piece: ChessPiece, row: number, col: number) => {
    const isDark = (row + col) % 2 === 1;
    const isLastMove = lastMove && (
      (lastMove.fromRow === row && lastMove.fromCol === col)
      || (lastMove.toRow === row && lastMove.toCol === col)
    );
    const possibleMove = possibleMoves.find(move => move.row === row && move.col === col);
    // Определяем буквенные и числовые обозначения
    const files = ['A','B','C','D','E','F','G','H'];
    const ranks = ['8','7','6','5','4','3','2','1'];

    return (
      <div
        key={`${row}-${col}`}
        className={`relative flex items-center justify-center w-full aspect-square ${
          isDark ? 'bg-[#769656]' : 'bg-[#EEEED2]'
        } touch-none`}
        data-row={row}
        data-col={col}
      >
        {isLastMove && (
          <div
            className="pointer-events-none absolute inset-0 z-10 ring-2 ring-inset"
            style={{
              backgroundColor: '#F5D48A',
              opacity: 0.68,
              boxShadow: 'inset 0 0 0 2px rgba(211, 166, 74, 0.8)',
            }}
            aria-hidden="true"
          />
        )}
        {/* Цифровые метки (ряды) - в верхнем левом углу */}
        {(selfColor === 'white' && col === 0) || (selfColor === 'black' && col === 7) ? (
          <span className="absolute top-0 left-1 text-gray-700 text-xs md:text-sm font-semibold pointer-events-none select-none">
            {ranks[row]}
          </span>
        ) : null}
          
        {/* Буквенные метки (колонки) - в нижнем правом углу */}
        {(selfColor === 'white' && row === 7) || (selfColor === 'black' && row === 0) ? (
          <span className="absolute bottom-0 right-1 text-gray-700 text-xs md:text-sm font-semibold pointer-events-none select-none">
            {files[col]}
          </span>
        ) : null}

        {possibleMove && (
          <div 
            className={`absolute ${
              possibleMove.type === 'attack' 
                ? 'w-full h-full rounded-full border-[4.5px] border-gray-500 opacity-50'
                : 'w-3 h-3 md:w-4 md:h-4 lg:w-5 lg:h-5 rounded-full bg-gray-500 opacity-50'
            }`}
            style={{
              top: possibleMove.type === 'attack' ? '0' : '50%',
              left: possibleMove.type === 'attack' ? '0' : '50%',
              transform: possibleMove.type === 'attack' ? 'none' : 'translate(-50%, -50%)'
            }}
          />
        )}
        {piece.piece && (
          <img
            src={`/img/${piece.piece}-${piece.color}.png`}
            alt={`${piece.color} ${piece.piece}`}
            className="w-[80%] h-[80%] object-contain cursor-pointer select-none piece"
            onMouseDown={(e) => handleMouseDown(e, row, col)}
            onTouchStart={(e) => handleTouchStart(e, row, col)}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            draggable="false"
          />
        )}
      </div>
    );
  };

  useEffect(() => {
    // Скрипт для подсчёта времени загрузки всех ресурсов
    window.addEventListener('load', () => {
      const resources = window.performance.getEntriesByType('resource');
      let totalTime = 0;
      resources.forEach(res => {
        totalTime += res.duration;
        console.log(`${res.name}: ${res.duration.toFixed(2)} ms`);
      });
      console.log(`Общее время загрузки всех ресурсов: ${totalTime.toFixed(2)} ms`);
    });
  }, []);

  const closeRules = useCallback(() => {
    if (rulesOnboarding) {
      try {
        localStorage.setItem('chess_rules_seen', 'true');
      } catch (_error) {
        // Закрытие правил не должно мешать игре.
      }
    }
    setRulesOnboarding(false);
    setRulesOpen(false);
  }, [rulesOnboarding]);

  return (
    <div className="flex flex-col justify-center items-center min-h-screen w-screen bg-gray-200 overflow-hidden">
      <div className="w-full max-w-[800px] p-3 text-center">
        {!isTelegramApp && (
          <div className="mb-2 flex justify-start">
            <button
              type="button"
              aria-label="Назад"
              onClick={onBackToMain}
              className="rounded px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-gray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
            >
              ← Назад
            </button>
          </div>
        )}
        {roomId && (
          <div className="mb-3 text-sm text-gray-700 break-words">
            <div className="mx-auto flex max-w-[800px] items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-sm">
              <div className="min-w-0 text-left">
                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Комната</div>
                <div className="max-w-[220px] truncate font-mono text-sm font-bold text-slate-800" title={roomId}>
                  {roomId}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {telegram.user?.id && (
                  <div className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1.5 font-bold text-amber-800">
                    <span aria-hidden="true">★</span>
                    <span>{internalStars}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRulesOnboarding(false);
                    setRulesOpen(true);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-bold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100"
                >
                  Правила
                </button>
              </div>
            </div>
            {opponentJoined && !matchStarted && !matchedViaSearch && (
              <p className="mt-2 font-semibold text-gray-900">Соперник присоединился: {opponentName}. Выберите время партии и добавку до оплаты ставки.</p>
            )}
            {paymentPending && (
              <p className="mt-2" role="status" aria-live="polite">Подтверждаем оплату в Telegram…</p>
            )}
            {opponentJoined && !matchStarted && telegram.isTelegramApp && (
              <div className="mt-3 flex flex-col items-center gap-3">
                <div className="flex flex-wrap justify-center gap-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <span>Время партии</span>
                    <select
                      aria-label="Время партии"
                      className="rounded border border-gray-300 bg-white px-2 py-1"
                      value={matchTimeMs}
                      disabled={settingsSaving || paymentPending}
                      onChange={(event) => void saveTimeSettings(Number(event.target.value), incrementMs)}
                    >
                      {MATCH_TIME_OPTIONS_MINUTES.map((minutes) => (
                        <option key={minutes} value={minutes * 60 * 1000}>{minutes} мин</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <span>Добавка за ход</span>
                    <select
                      aria-label="Добавка за ход"
                      className="rounded border border-gray-300 bg-white px-2 py-1"
                      value={incrementMs}
                      disabled={settingsSaving || paymentPending}
                      onChange={(event) => void saveTimeSettings(matchTimeMs, Number(event.target.value))}
                    >
                      {INCREMENT_OPTIONS_SECONDS.map((seconds) => (
                        <option key={seconds} value={seconds * 1000}>+{seconds} сек</option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="text-xs text-gray-600">Настройки общие для обоих игроков. Соперник увидит их до оплаты.</p>
                {settingsSaving && <p className="text-sm text-gray-600" role="status">Сохраняем настройки…</p>}
                {settingsError && <p className="text-sm text-red-700" role="alert">{settingsError}</p>}
                <button
                  className="bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  onClick={() => void requestStakeInvoice()}
                  disabled={paymentPending || settingsSaving}
                >
                  {paymentPending ? 'Проверяем оплату…' : internalStars >= stakeAmount ? 'Оплатить ставку и начать' : `Пополнить на ${stakeAmount} звёзд`}
                </button>
              </div>
            )}
            {inviteUrl && (
              <div className="mt-2 flex items-center justify-center gap-2">
                <button
                  className="bg-blue-500 hover:bg-blue-600 text-white text-sm py-1 px-3 rounded"
                  onClick={() => {
                    const shareText = encodeURIComponent("Присоединяйся ко мне в шахматы!");
                    const shareUrl = encodeURIComponent(`https://t.me/twa_chess_ton_bot?startapp=${roomId}`);
                    telegram.openTelegramLink(
                      `https://t.me/share/url?url=${shareUrl}&text=${shareText}`
                    );
                  }}
                >
                  Поделиться с контактами Telegram
                </button>
              </div>

            )}
          </div>
        )}
      </div>
      {winner && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-result-title"
            className="relative w-full max-w-sm rounded-2xl bg-white px-5 py-6 text-center shadow-2xl sm:p-8"
          >
            <button
              type="button"
              aria-label="Закрыть"
              className="absolute top-2 right-2 text-gray-500 hover:text-gray-700 text-2xl font-bold"
              onClick={() => setWinner(null)}
            >
              &times;
            </button>
            <h2 id="game-result-title" className="mb-3 pr-6 text-2xl font-black text-slate-900 sm:text-3xl">
              {winner === 'white' ? 'Белые' : 'Черные'} победили!
            </h2>
            <p className="mb-4 rounded-xl bg-slate-100 px-3 py-2 text-base font-bold text-slate-700 sm:text-xl">
              {endReason === 'timeout' ? 'Время соперника истекло.' : 'Мат!'}
            </p>
            {winner === selfColor && (
              <p className="mb-4 text-sm font-semibold text-slate-700 sm:text-base">
                Начислено {prizeAmount} внутренних звёзд. Баланс: {internalStars}
              </p>
            )}
            <button
              className="bg-blue-500 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded"
              onClick={() => window.location.reload()}
            >
              Начать новую игру
            </button>
          </div>
        </div>
      )}
      <ChessRules open={rulesOpen} onboarding={rulesOnboarding} onClose={closeRules} />
      <div className="mb-3 grid w-full max-w-[800px] grid-cols-[minmax(0,1fr)_88px_minmax(0,1fr)] items-stretch gap-2 px-2 font-mono sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)] sm:gap-3 sm:px-4">
        <div
          className={`min-w-0 rounded-xl border px-2 py-2 text-left shadow-sm transition-colors sm:px-3 ${
            matchStarted && currentTurn === 'white'
              ? 'border-emerald-500 bg-emerald-100 ring-2 ring-emerald-300/80 shadow-md'
              : 'border-slate-200 bg-white/90'
          }`}
        >
          <div className="truncate text-[11px] font-bold uppercase tracking-wide text-slate-500">Белые</div>
          {selfColor === 'white' ? (
            <div className="mt-0.5 truncate text-xs font-bold text-slate-800 sm:text-sm" title={selfName}>
              {selfName}
            </div>
          ) : (
            <div className="mt-0.5 min-w-0" title={opponentName}>
              <div className="truncate text-xs font-bold text-slate-800 sm:text-sm">{opponentName}</div>
              {opponentDisconnected && (
                <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-800" role="status" aria-label="Соперник вылетел">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  Вылетел
                </div>
              )}
            </div>
          )}
          <div className={`mt-1 inline-block rounded-md px-1.5 py-0.5 text-lg font-black leading-none sm:text-xl ${matchStarted && currentTurn === 'white' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-700'}`}>
            {formatClock(remainingTime('white'))}
          </div>
        </div>

        <div className="flex min-w-0 flex-col justify-center rounded-xl border border-slate-200 bg-slate-50 px-1.5 py-2 text-center shadow-sm sm:px-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Ставка</span>
          <span className="mt-0.5 text-sm font-black text-slate-800">{stakeAmount} ★</span>
          <div className="my-1 h-px bg-slate-200" />
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Приз</span>
          <span className="text-sm font-black text-emerald-700">{Math.round(stakeAmount * 1.5)} ★</span>
        </div>

        <div
          className={`min-w-0 rounded-xl border px-2 py-2 text-right shadow-sm transition-colors sm:px-3 ${
            matchStarted && currentTurn === 'black'
              ? 'border-emerald-500 bg-emerald-100 ring-2 ring-emerald-300/80 shadow-md'
              : 'border-slate-200 bg-white/90'
          }`}
        >
          <div className="truncate text-[11px] font-bold uppercase tracking-wide text-slate-500">Чёрные</div>
          {selfColor === 'black' ? (
            <div className="mt-0.5 truncate text-xs font-bold text-slate-800 sm:text-sm" title={selfName}>
              {selfName}
            </div>
          ) : (
            <div className="mt-0.5 min-w-0" title={opponentName}>
              <div className="truncate text-xs font-bold text-slate-800 sm:text-sm">{opponentName}</div>
              {opponentDisconnected && (
                <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-800" role="status" aria-label="Соперник вылетел">
                  Вылетел
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                </div>
              )}
            </div>
          )}
          <div className={`mt-1 inline-block rounded-md px-1.5 py-0.5 text-lg font-black leading-none sm:text-xl ${matchStarted && currentTurn === 'black' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-700'}`}>
            {formatClock(remainingTime('black'))}
          </div>
        </div>
      </div>
      {positionError ? (
        <div className="p-6 text-center text-red-700" role="alert">
          <p>{positionError}</p>
          <button
            type="button"
            className="mt-3 rounded bg-blue-600 px-4 py-2 font-semibold text-white"
            onClick={() => window.location.reload()}
          >
            Попробовать снова
          </button>
        </div>
      ) : !positionReady ? (
        <p className="p-6 text-center text-gray-700" role="status">Загружаем позицию партии…</p>
      ) : (
      <div ref={boardContainerRef} className={`relative w-[100vw] max-w-[504px] md:max-w-[672px] lg:max-w-[800px] aspect-square touch-none`}>
        <div className={`grid grid-cols-8 border-4 border-gray-800 bg-white absolute inset-0 ${selfColor === 'black' ? '' : ''}`}>
          {(() => {
            // Определяем порядок строк и столбцов для отрисовки
            // Если игрок белый, идем от 0 до 7
            // Если игрок черный, идем от 7 до 0 (т.е. 7-i)
            const rowsToRender = selfColor === 'white' ? Array.from({ length: 8 }, (_, i) => i) : Array.from({ length: 8 }, (_, i) => 7 - i);
            const colsToRender = selfColor === 'white' ? Array.from({ length: 8 }, (_, i) => i) : Array.from({ length: 8 }, (_, i) => 7 - i);

            return rowsToRender.map((rowIndex) => // rowIndex здесь - это реальный индекс из board (0-7), но порядок итерации задан rowsToRender
              colsToRender.map((colIndex) => { // colIndex здесь - это реальный индекс из board (0-7), но порядок итерации задан colsToRender
                const piece = board[rowIndex][colIndex]; // Получаем фигуру из фактического состояния доски
                return (
                  <div key={`wrap-${rowIndex}-${colIndex}`}> {/* Удален rotate-180 */}
                    {renderCell(piece, rowIndex, colIndex)} {/* Передаем фактические координаты фигуры */}
                  </div>
                );
              })
            );
          })()}
          {promotion && (
          <div className="absolute inset-0 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-lg p-2 flex flex-col items-center gap-2">
              <button className="p-1 hover:bg-gray-100 rounded" onClick={() => handlePromote('queen')}>
                <img src={`/img/queen-${promotion.color}.png`} alt="Ферзь" className="w-16 h-16 object-contain" />
              </button>
              <button className="p-1 hover:bg-gray-100 rounded" onClick={() => handlePromote('rook')}>
                <img src={`/img/rook-${promotion.color}.png`} alt="Ладья" className="w-16 h-16 object-contain" />
              </button>
              <button className="p-1 hover:bg-gray-100 rounded" onClick={() => handlePromote('bishop')}>
                <img src={`/img/bishop-${promotion.color}.png`} alt="Слон" className="w-16 h-16 object-contain" />
              </button>
              <button className="p-1 hover:bg-gray-100 rounded" onClick={() => handlePromote('knight')}>
                <img src={`/img/knight-${promotion.color}.png`} alt="Конь" className="w-16 h-16 object-contain" />
              </button>
            </div>
          </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};

export default ChessLobby; 