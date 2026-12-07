import React, {
	createContext,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
	ReactNode,
} from "react";
import InAppKeyboard from "../components/InAppKeyboard";

interface KeyboardContextValue {
	showKeyboard: (onEnter?: () => void) => void;
	hideKeyboard: () => void;
	isVisible: boolean;
}

type KeyboardActions = Pick<KeyboardContextValue, "showKeyboard" | "hideKeyboard">;
// Showing and hiding never change, so the screen as a whole (which only ever hides the keyboard) is not redrawn when it opens or
// closes: only the parts that read isVisible are.
const KeyboardActionsContext = createContext<KeyboardActions>({
	showKeyboard: () => {},
	hideKeyboard: () => {},
});
const KeyboardVisibleContext = createContext(false);

export function KeyboardProvider({ children }: { children: ReactNode }) {
	const [enterHandler, setEnterHandler] = useState<{ fn?: () => void }>({});
	const [visible, setVisible] = useState(false);
	const targetRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
	// Timestamp of last open — backdrop ignores events within 300ms of this
	const openedAtRef = useRef<number>(0);

	const showKeyboard = useCallback((onEnter?: () => void) => {
		const el = document.activeElement;
		if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
			targetRef.current = el;
		}
		openedAtRef.current = Date.now();
		setEnterHandler({ fn: onEnter });
		setVisible(true);
	}, []);

	const hideKeyboard = useCallback(() => {
		setVisible(false);
		setEnterHandler({});
		// Do NOT blur here — blurring programmatically causes the input to re-fire
		// onFocus which immediately re-opens the keyboard in a loop.
		targetRef.current = null;
	}, []);

	const actions = useMemo(() => ({ showKeyboard, hideKeyboard }), [showKeyboard, hideKeyboard]);
	return (
		<KeyboardActionsContext.Provider value={actions}>
		<KeyboardVisibleContext.Provider value={visible}>
			{children}
			{visible && (
				<InAppKeyboard
					targetRef={targetRef}
					openedAtRef={openedAtRef}
					onEnter={enterHandler.fn}
					onClose={hideKeyboard}
				/>
			)}
		</KeyboardVisibleContext.Provider>
		</KeyboardActionsContext.Provider>
	);
}

export function useKeyboard(): KeyboardContextValue {
	return { ...useContext(KeyboardActionsContext), isVisible: useContext(KeyboardVisibleContext) };
}

/** Showing and hiding only: a component using this is not redrawn when the keyboard opens or closes. */
export function useKeyboardActions(): KeyboardActions {
	return useContext(KeyboardActionsContext);
}
