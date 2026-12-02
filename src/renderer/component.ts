import type { Component, ComponentTypes, Vnode } from 'mithril';

/**
 * Mithril 2.3 components are plain objects with a `view` method. The bundled
 * @types/mithril (2.2-era) only accepts *class-like* constructs as JSX element
 * types, so a plain object fails JSX type-checking. `defineComponent` casts the
 * object to a constructor whose instance carries both the component methods and
 * a Vnode shape — exactly what the JSX typings require — while the runtime
 * value stays the same plain object. No runtime behaviour is changed.
 */
type ComponentInstance<P, S> = Vnode<P, S> & Component<P, S> & {
  tag: ComponentTypes<P, S>;
};

export type ComponentCtor<P = {}, S = {}> = new () => ComponentInstance<P, S>;

export function defineComponent<P = {}, S = {}>(
  component: Component<P, S>,
): ComponentCtor<P, S> {
  return component as unknown as ComponentCtor<P, S>;
}
