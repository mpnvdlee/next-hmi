import '../../testSdk';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Image from './index';

function renderImage(properties: Record<string, unknown>) {
  return render(
    <MemoryRouter>
      <Image properties={properties} />
    </MemoryRouter>,
  );
}

describe('Image', () => {
  it('renders an img element resolved from the src property', () => {
    renderImage({ src: '/assets/images/plant.png', alt: 'Plant overview' });

    const img = screen.getByRole('img', { name: 'Plant overview' });
    expect(img).toHaveAttribute('src', '/assets/images/plant.png');
  });

  it('roots a bound asset path under /assets, the way a $static payload arrives', () => {
    // A $var or $urlParam on the asset field delivers the stored path verbatim;
    // in `src` a project-relative one would resolve against the page url.
    renderImage({ src: 'images/plant.png', alt: 'Plant overview' });

    const img = screen.getByRole('img', { name: 'Plant overview' });
    expect(img).toHaveAttribute('src', '/assets/images/plant.png');
  });

  it('leaves an already-resolved asset url alone', () => {
    renderImage({ src: { $static: { path: 'images/plant.png' } }, alt: 'Plant overview' });

    const img = screen.getByRole('img', { name: 'Plant overview' });
    expect(img).toHaveAttribute('src', '/assets/images/plant.png');
  });

  it('leaves a remote url alone', () => {
    renderImage({ src: 'https://cdn.example.com/plant.png', alt: 'Plant overview' });

    const img = screen.getByRole('img', { name: 'Plant overview' });
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/plant.png');
  });

  it('turns by its Rotation through a custom property', () => {
    const { container } = renderImage({ src: '/assets/images/plant.png', rotation: 270 });

    const root = container.querySelector<HTMLElement>('.hmi-image')!;
    expect(root.style.getPropertyValue('--hmi-image-rotation')).toBe('270deg');
  });

  it('spins at the chosen speed and direction while Spin is on', () => {
    const { container } = renderImage({
      src: '/assets/images/fan.png',
      spin: true,
      spinSpeed: 'slow',
      spinDirection: 'ccw',
    });

    const root = container.querySelector<HTMLElement>('.hmi-image')!;
    expect(root).toHaveClass(
      'hmi-image--spin',
      'hmi-image--spinning',
      'hmi-image--spin-slow',
      'hmi-image--spin-ccw',
    );
  });

  // A paused animation still costs a compositor layer, so one that never spun has none.
  it('attaches the spin only once it has spun, then keeps it paused', () => {
    const view = renderImage({ src: '/assets/images/fan.png', spin: false });
    const root = view.container.querySelector<HTMLElement>('.hmi-image')!;
    expect(root).not.toHaveClass('hmi-image--spin');

    view.rerender(
      <MemoryRouter>
        <Image properties={{ src: '/assets/images/fan.png', spin: true }} />
      </MemoryRouter>,
    );
    expect(root).toHaveClass('hmi-image--spin', 'hmi-image--spinning');

    view.rerender(
      <MemoryRouter>
        <Image properties={{ src: '/assets/images/fan.png', spin: false }} />
      </MemoryRouter>,
    );
    expect(root).toHaveClass('hmi-image--spin');
    expect(root).not.toHaveClass('hmi-image--spinning');
  });

  it('stays paused at normal speed and clockwise by default', () => {
    const { container } = renderImage({ src: '/assets/images/fan.png', spinSpeed: 'bogus' });

    const root = container.querySelector<HTMLElement>('.hmi-image')!;
    expect(root.className).toBe('hmi-component hmi-image');
  });

  it('shows a placeholder when no src is set', () => {
    renderImage({});

    expect(screen.getByText('No image')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('renders positioned indicators over the image', () => {
    const { container } = renderImage({
      src: '/assets/images/plant.png',
      indicators: [{ id: 'ind-1', x: 0.3, y: 0.7, label: 'Tank A' }],
    });

    expect(screen.getByText('Tank A')).toBeInTheDocument();
    const indicator = container.querySelector('.hmi-image__indicator') as HTMLElement;
    expect(indicator.style.left).toBe('30%');
    expect(indicator.style.top).toBe('70%');
  });
});
