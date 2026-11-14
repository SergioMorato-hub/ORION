import { act, renderHook } from '@testing-library/react';
import { useTheme } from './useTheme';

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark', 'light');
  });

  it('applies and persists the selected theme', () => {
    const { result } = renderHook(() => useTheme());

    act(() => {
      result.current.setMode('day');
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('day');
    expect(localStorage.getItem('orion:theme')).toBe('day');
  });

  it('migrates the previous theme preference without changing it', () => {
    localStorage.setItem('momentum:theme', 'night');

    const { result } = renderHook(() => useTheme());

    expect(result.current.mode).toBe('night');
    expect(localStorage.getItem('orion:theme')).toBe('night');
    expect(localStorage.getItem('momentum:theme')).toBeNull();
  });
});
