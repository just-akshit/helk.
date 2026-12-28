import type { Vector3, Quaternion, Euler, Matrix4 } from 'three';
import { _v, _q, _e, _m } from '../src/reader-common.ts';

type IsUntyped<T> = 0 extends (1 & T) ? true : false;
type MustBeTyped<T extends false> = T;
export type VectorParameterIsTyped = MustBeTyped<IsUntyped<Parameters<Vector3['set']>[0]>>;
export type QuaternionParameterIsTyped = MustBeTyped<IsUntyped<Parameters<Quaternion['set']>[0]>>;
export type EulerParameterIsTyped = MustBeTyped<IsUntyped<Parameters<Euler['set']>[0]>>;
export type MatrixParameterIsTyped = MustBeTyped<IsUntyped<Parameters<Matrix4['set']>[0]>>;
export type ReaderVectorIsTyped = MustBeTyped<IsUntyped<typeof _v>>;
export type ReaderQuaternionIsTyped = MustBeTyped<IsUntyped<typeof _q>>;
export type ReaderEulerIsTyped = MustBeTyped<IsUntyped<typeof _e>>;
export type ReaderMatrixIsTyped = MustBeTyped<IsUntyped<typeof _m>>;
