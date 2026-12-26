/*
 * Copyright (c) 2026-present The Aspectran Project
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package com.aspectran.aspectow.node.management.anatomy;

import com.aspectran.core.component.bean.proxy.BeanMethodInterceptor;
import com.aspectran.core.component.bean.proxy.MethodInvocation;
import com.aspectran.core.context.DefaultActivityContext;
import org.jspecify.annotations.NonNull;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AnatomyDataServiceTest {

    @Test
    @SuppressWarnings("unchecked")
    void testGetAnatomyDataIncludesBeanMethodInterceptors() {
        DefaultActivityContext context = new DefaultActivityContext(
                getClass().getClassLoader(), null, null);
        context.addBeanMethodInterceptor(new HighOrderInterceptor());
        context.addBeanMethodInterceptor(new LowOrderInterceptor());

        AnatomyDataService service = new AnatomyDataService();
        Map<String, Object> anatomyData = service.getAnatomyData(context);

        List<Map<String, Object>> interceptors =
                (List<Map<String, Object>>) anatomyData.get("Bean Method Interceptors");
        assertNotNull(interceptors);
        assertEquals(2, interceptors.size());

        Map<String, Object> first = interceptors.get(0);
        assertEquals(LowOrderInterceptor.class.getName(), first.get("name"));
        String firstApon = (String) first.get("apon");
        assertTrue(firstApon.contains("class: " + LowOrderInterceptor.class.getName()));
        assertTrue(firstApon.contains("order: -10"));

        Map<String, Object> second = interceptors.get(1);
        assertEquals(HighOrderInterceptor.class.getName(), second.get("name"));
        String secondApon = (String) second.get("apon");
        assertTrue(secondApon.contains("class: " + HighOrderInterceptor.class.getName()));
        assertTrue(secondApon.contains("order: 100"));
    }

    private static class LowOrderInterceptor implements BeanMethodInterceptor {

        @Override
        public int getOrder() {
            return -10;
        }

        @Override
        public boolean supports(@NonNull Class<?> targetClass, @NonNull Method method) {
            return false;
        }

        @Override
        public Object invoke(@NonNull MethodInvocation invocation) throws Exception {
            return invocation.proceed();
        }

    }

    private static class HighOrderInterceptor implements BeanMethodInterceptor {

        @Override
        public int getOrder() {
            return 100;
        }

        @Override
        public boolean supports(@NonNull Class<?> targetClass, @NonNull Method method) {
            return false;
        }

        @Override
        public Object invoke(@NonNull MethodInvocation invocation) throws Exception {
            return invocation.proceed();
        }

    }

}
