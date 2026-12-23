// Which parts of TeachAID this school has turned off, for anything that needs to hide with them.
import { createContext, useContext } from 'react';
import type { FeatureId } from '../features';

const Off = createContext<FeatureId[]>([]);
export const FeaturesOff = Off.Provider;
/** Asks whether a part of TeachAID is on at this school. */
export function useOn() {
  const off = useContext(Off);
  return (id?: FeatureId) => !id || !off.includes(id);
}
