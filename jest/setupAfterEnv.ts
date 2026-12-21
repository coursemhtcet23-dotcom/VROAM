import { configure } from '@testing-library/react-native';

// findBy*/waitFor default to 1 s, which parallel runs on slower machines occasionally exceed.
configure({ asyncUtilTimeout: 5000 });
