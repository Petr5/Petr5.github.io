// ... existing code ...
import React, { useEffect, useLayoutEffect, useCallback, useState } from 'react';
import { useTelegram } from './telegram/useTelegram';
import './index.css';
import ChessLobby from './ChessLobby';
import MyGames from './MyGames';

const App: React.FC = () => {
    // Деструктурируем все необходимые свойства из useTelegram
    const {
        init,
        expand,
        isTelegramApp,
        showMainButton,
        close,
        startParam,
        backgroundColor,
        textColor,
        showBackButton,
        openTelegramLink,
        user,
        initData,
    } = useTelegram();

    const [roomId, setRoomId] = useState<string | null>(
        () => new URLSearchParams(window.location.search).get('room')
    );
    const [showMyGames, setShowMyGames] = useState<boolean>(false);
    const [internalStars, setInternalStars] = useState<number | null>(null);
    const [matchmaking, setMatchmaking] = useState(false);
    const [matchmakingError, setMatchmakingError] = useState<string | null>(null);

    const getApiBase = useCallback(() => {
        let apiBase = (import.meta as any).env?.VITE_API_BASE?.trim();
        if (!apiBase && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
            apiBase = 'http://localhost:3000';
        }
        return apiBase ? apiBase.replace(/\/$/, '') : '';
    }, []);

    const cancelMatchmaking = useCallback(async () => {
        if (!user?.id) return;
        const apiBase = getApiBase();
        if (!apiBase) return;
        try {
            await fetch(`${apiBase}/api/matchmaking/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: String(user.id), initData }),
            });
        } finally {
            setMatchmaking(false);
        }
    }, [getApiBase, initData, user?.id]);

    const handleStartMatchmaking = useCallback(async () => {
        if (!user?.id) {
            setMatchmakingError('Не удалось определить пользователя Telegram.');
            return;
        }
        const apiBase = getApiBase();
        if (!apiBase) {
            setMatchmakingError('Сервер матчмейкинга недоступен.');
            return;
        }
        setMatchmakingError(null);
        setMatchmaking(true);
        try {
            const displayName = user.username ? `@${user.username}` : user.first_name;
            const response = await fetch(`${apiBase}/api/matchmaking/enqueue`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    userId: String(user.id),
                    displayName,
                    initData,
                }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Не удалось начать поиск');
            if (data.matched && data.roomId) setRoomId(data.roomId);
        } catch (error) {
            setMatchmaking(false);
            setMatchmakingError(error instanceof Error ? error.message : 'Не удалось начать поиск');
        }
    }, [getApiBase, initData, user]);

    useEffect(() => {
        if (!matchmaking || !user?.id) return;
        const apiBase = getApiBase();
        if (!apiBase) return;

        const intervalId = window.setInterval(async () => {
            try {
                const response = await fetch(`${apiBase}/api/matchmaking/status`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId: String(user.id), initData }),
                });
                if (!response.ok) return;
                const data = await response.json();
                if (data.matched && data.roomId) {
                    window.clearInterval(intervalId);
                    setMatchmaking(false);
                    setRoomId(data.roomId);
                }
            } catch (_error) {
                // Следующая попытка опроса повторит запрос.
            }
        }, 1000);
        return () => window.clearInterval(intervalId);
    }, [matchmaking, getApiBase, initData, user?.id]);

    useEffect(() => {
        init();
        expand(); // Expand the app to full screen on load
    }, [init, expand]);

    useEffect(() => {
        if (!user?.id || roomId || showMyGames) return;

        let apiBase = (import.meta as any).env?.VITE_API_BASE?.trim();
        if (!apiBase && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
            apiBase = 'http://localhost:3000';
        }
        if (!apiBase) return;

        const controller = new AbortController();
        fetch(`${apiBase.replace(/\/$/, '')}/api/balance`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: String(user.id), initData }),
            signal: controller.signal,
        })
            .then(async (response) => {
                if (!response.ok) throw new Error(`Balance request failed: ${response.status}`);
                const data: { balance: number } = await response.json();
                setInternalStars(data.balance);
            })
            .catch((error) => {
                if (error.name !== 'AbortError') console.error('Не удалось загрузить баланс:', error);
            });

        return () => controller.abort();
    }, [user?.id, initData, roomId, showMyGames]);

    // Обработка настройки UI, специфичного для приложения Telegram
    useEffect(() => {
        if (isTelegramApp) {
            // Устанавливаем цвета в соответствии с темой Telegram
            if (backgroundColor) {
                document.body.style.backgroundColor = backgroundColor;
            }
            if (textColor) {
                document.body.style.color = textColor;
            }

            // Показываем главную кнопку для новой игры
            showMainButton('Начать новую игру', () => {
                const newRoomId = typeof crypto !== 'undefined'
                    ? crypto.randomUUID().slice(0, 8)
                    : Math.random().toString(36).slice(2, 10);
                setRoomId(newRoomId); // Устанавливаем новый roomId для начала новой игры
            });

            // Показываем кнопку "Назад"
            showBackButton(() => {
                close();
            });
        }
    }, [isTelegramApp, backgroundColor, textColor, showMainButton, close, showBackButton, setRoomId, roomId]);

    // Проверяем наличие roomId в URL или startParam
    useEffect(() => {
        const urlRoom = new URLSearchParams(window.location.search).get('room');
        if (urlRoom) {
            setRoomId(urlRoom);
        } else if (startParam) {
            setRoomId(startParam);
        }
    }, [startParam]);

    useLayoutEffect(() => {
        const url = new URL(window.location.href);
        if (roomId) {
            url.searchParams.set('room', roomId);
        } else {
            url.searchParams.delete('room');
        }
        window.history.replaceState(window.history.state, '', url);
    }, [roomId]);

    // Утилитарная функция для генерации deeplink
    const generateDeepLink = useCallback((id: string) => {
        const botUsername = (import.meta as any).env?.VITE_TG_BOT_USERNAME || '';
        return botUsername
            ? `https://t.me/${botUsername}?startapp=${id}`
            : `${window.location.origin}?room=${id}`;
    }, []);

    const handleInviteFriend = useCallback(() => {
        const newRoomId = typeof crypto !== 'undefined'
            ? crypto.randomUUID().slice(0, 8)
            : Math.random().toString(36).slice(2, 10);

        const deepLink = generateDeepLink(newRoomId);
        const shareText = "Присоединяйся ко мне в шахматы!";

        // Формируем URL для нативной кнопки "Поделиться" Telegram
        const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(deepLink)}&text=${encodeURIComponent(shareText)}`;

        // Открываем ссылку в новом окне, чтобы инициировать шаринг через Telegram
        openTelegramLink(telegramShareUrl);

        // Важно: теперь мы устанавливаем roomId для приглашающего пользователя, чтобы он сам начал игру
        setRoomId(newRoomId);
    }, [generateDeepLink, setRoomId, openTelegramLink]);


    const handleMyGames = () => {
        setShowMyGames(true);
    };

    const handleBackToMain = () => {
        setShowMyGames(false);
        setRoomId(null);
    };

    const handleJoinGame = (gameRoomId: string) => {
        setRoomId(gameRoomId);
        setShowMyGames(false);
    };

    if (roomId) {
        return <ChessLobby roomId={roomId} onBackToMain={handleBackToMain} />;
    }

    if (showMyGames) {
        return <MyGames onBackToMain={handleBackToMain} onJoinGame={handleJoinGame} />;
    }

    return (
        <div className="flex flex-col h-screen w-screen justify-between items-center bg-gray-100 p-4 relative">
            {user && ( // Отображаем иконку профиля, только если данные пользователя доступны
                <div className="absolute top-4 right-4 flex items-center bg-gray-200 p-2 rounded-lg shadow-md">
                    {user.photo_url && (
                        <img
                            src={user.photo_url}
                            alt="Profile"
                            className="w-8 h-8 rounded-full mr-2"
                        />
                    )}
                    <span className="text-gray-800 font-semibold text-sm">
                        {user.username || user.first_name}
                    </span>
                </div>
            )}

            <h1 className="text-2xl font-bold text-center text-gray-800 mb-4 mt-20">Добро пожаловать шахматы в Телеграмм</h1> {/* Увеличен mt-20 для отступа от иконки */}

            {user && (
                <div className="mb-4 flex w-full max-w-sm items-center justify-between border border-emerald-200 bg-white px-4 py-3 shadow-sm">
                    <span className="text-sm font-medium text-gray-600">Внутренние звёзды</span>
                    <span className="text-lg font-bold text-emerald-800">
                        {internalStars === null ? '…' : internalStars}
                    </span>
                </div>
            )}

            {/* Контейнер для кнопок: занимает всю доступную высоту и распределяет кнопки равномерно */}
            <div className="flex flex-col w-full flex-grow justify-between items-center">
                <button
                    onClick={matchmaking ? cancelMatchmaking : handleStartMatchmaking}
                    disabled={!user}
                    className="w-full flex-grow py-4 bg-emerald-700 hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60 text-white font-bold shadow-none text-lg"
                >
                    {matchmaking ? 'Отменить поиск' : 'Начать поиск'}
                </button>
                {matchmakingError && (
                    <p className="w-full py-2 text-center text-sm text-red-700" role="alert">{matchmakingError}</p>
                )}
                {matchmaking && (
                    <p className="w-full py-2 text-center text-sm text-emerald-800" role="status">Ищем соперника…</p>
                )}
                <div className="w-full h-px bg-gray-600 my-1"></div>
                <button
                    onClick={handleInviteFriend}
                    className="w-full flex-grow py-4 bg-slate-800 hover:bg-slate-900 bg-opacity-40 text-white font-bold shadow-none text-lg"
                >
                    Пригласить друга
                </button>
                {/* Разделительная полоска между кнопками */}
                <div className="w-full h-px bg-gray-600 my-1"></div>
                <button
                    onClick={handleMyGames}
                    className="w-full flex-grow py-4 bg-slate-800 hover:bg-slate-900 bg-opacity-40 text-white font-bold shadow-none text-lg"
                >
                    Мои партии
                </button>
            </div>
            {/* Кнопка "Поделиться ссылкой" удалена */}
        </div>
    );
};

export default App;